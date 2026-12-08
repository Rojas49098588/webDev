// Login sessions and the 2-step sign-in, kept in server memory.
// A server restart signs everyone out, which is fine for one server.
import { config } from './config.js'
import { randomToken, randomDigits, sha256, safeEqual } from './crypto.js'
import { HttpError } from './validation.js'

export const SESSION_COOKIE = 'sc_session'

// ---------- Sessions ----------

const sessions = new Map() // token -> session

export function createSession(account) {
  const token = randomToken()
  const now = Date.now()
  const session = {
    token,
    username: account.username,
    role: account.role,
    csrfToken: randomToken(),
    createdAt: now,
    lastSeenAt: now,
  }
  sessions.set(token, session)
  return session
}

function isExpired(session, now = Date.now()) {
  return (
    now - session.lastSeenAt > config.sessionIdleMinutes * 60_000 ||
    now - session.createdAt > config.sessionMaxHours * 3_600_000
  )
}

export function getSession(token) {
  const session = token ? sessions.get(token) : null
  if (!session) {
    return null
  }
  if (isExpired(session)) {
    sessions.delete(token)
    return null
  }
  session.lastSeenAt = Date.now()
  return session
}

export function removeSession(token) {
  sessions.delete(token)
}

// Signs a user out everywhere, e.g. after their account is archived.
export function removeSessionsFor(username) {
  for (const [token, session] of sessions) {
    if (session.username === username) {
      sessions.delete(token)
    }
  }
}

export function cookieOptions() {
  return {
    httpOnly: true, // page scripts can't read it, so an XSS bug can't steal it
    sameSite: 'strict', // not sent on requests started by other sites (CSRF)
    secure: config.production, // HTTPS only when deployed
    path: '/',
    maxAge: config.sessionMaxHours * 3_600_000,
  }
}

// ---------- Security codes (second sign-in step) ----------

const CODE_TTL_MS = 5 * 60_000
const CODE_ATTEMPTS = 3
const RESEND_WINDOW_MS = 10 * 60_000

const pendingLogins = new Map() // username -> { codeHash, expiresAt, attemptsLeft, passwordCheckedAt }

// Called after the password is right. Returns the plain code for the email.
export function startSecondStep(username) {
  const code = randomDigits(4)
  const existing = pendingLogins.get(username)
  pendingLogins.set(username, {
    codeHash: sha256(code),
    expiresAt: Date.now() + CODE_TTL_MS,
    attemptsLeft: CODE_ATTEMPTS,
    passwordCheckedAt: existing?.passwordCheckedAt ?? Date.now(),
  })
  return code
}

export function canResendCode(username) {
  const pending = pendingLogins.get(username)
  return Boolean(pending) && Date.now() - pending.passwordCheckedAt < RESEND_WINDOW_MS
}

export function clearSecondStep(username) {
  pendingLogins.delete(username)
}

// Throws a 401 with a message the page can show, or returns true.
export function checkSecurityCode(username, code) {
  const pending = pendingLogins.get(username)
  if (!pending) {
    throw new HttpError(401, 'Sign in with your username and password first.')
  }
  if (Date.now() > pending.expiresAt) {
    throw new HttpError(401, 'Code expired. Request a new one.')
  }
  if (pending.attemptsLeft <= 0) {
    throw new HttpError(401, 'Too many wrong codes. Request a new one.')
  }
  if (!safeEqual(sha256(String(code ?? '').trim()), pending.codeHash)) {
    pending.attemptsLeft -= 1
    throw new HttpError(
      401,
      pending.attemptsLeft > 0 ? 'Invalid code.' : 'Too many wrong codes. Request a new one.'
    )
  }
  pendingLogins.delete(username)
  return true
}

// ---------- Failed password lockout ----------
// 5 wrong passwords in a row locks that username for 15 minutes.

const failures = new Map() // username -> { count, lockedUntil }

export function assertNotLocked(username) {
  const entry = failures.get(username)
  if (entry?.lockedUntil && Date.now() < entry.lockedUntil) {
    const minutes = Math.ceil((entry.lockedUntil - Date.now()) / 60_000)
    throw new HttpError(429, `Too many failed sign-ins. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`)
  }
}

export function recordFailure(username) {
  const entry = failures.get(username) ?? { count: 0, lockedUntil: 0 }
  entry.count += 1
  if (entry.count >= 5) {
    entry.lockedUntil = Date.now() + 15 * 60_000
    entry.count = 0
  }
  failures.set(username, entry)
}

export function clearFailures(username) {
  failures.delete(username)
}
