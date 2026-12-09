// Sign-in, sign-out, passwords, and the public account request form.
import { Router } from 'express'
import { q } from '../db.js'
import { encrypt, lookupHash, hashPassword, verifyPassword, burnPasswordCheck } from '../crypto.js'
import { sendSecurityCode } from '../mailer.js'
import { route, requireSession, requireCsrf, loadAccount } from '../middleware.js'
import { config } from '../config.js'
import {
  createSession,
  removeSession,
  removeSessionsFor,
  cookieOptions,
  SESSION_COOKIE,
  startSecondStep,
  canResendCode,
  checkSecurityCode,
  clearSecondStep,
  assertNotLocked,
  recordFailure,
  clearFailures,
} from '../sessions.js'
import {
  HttpError,
  check,
  str,
  validateName,
  validateEmail,
  validatePhone,
  normalizePhone,
  validatePassword,
  validateAddress,
} from '../validation.js'

const router = Router()

function maskEmail(email) {
  const [local, domain] = email.split('@')
  return `${local[0]}***@${domain}`
}

function publicAccount(account) {
  return {
    id: account.role === 'admin' ? null : account.username,
    username: account.username,
    role: account.role,
    firstName: account.firstName,
    lastName: account.lastName,
    email: account.email,
    mustChangePassword: account.mustChangePassword,
  }
}

async function passwordHashFor(username) {
  const rows = await q(
    `SELECT password_hash, active FROM users WHERE username = ?
     UNION ALL SELECT password_hash, TRUE FROM admin WHERE username = ?`,
    [username, username]
  )
  return rows[0] ?? null
}

// Step 1: username + password. If right, email a 4-digit code.
router.post(
  '/login',
  route(async (req, res) => {
    const username = str(req.body?.username).toLowerCase()
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    if (!username || !password) {
      throw new HttpError(400, 'Username and password are required.')
    }
    assertNotLocked(username)

    const row = await passwordHashFor(username)
    const ok = row && row.active ? await verifyPassword(password, row.password_hash) : await burnPasswordCheck(password)
    if (!ok) {
      recordFailure(username)
      // Same message whether the username or the password was wrong.
      throw new HttpError(401, 'Invalid username or password.')
    }
    clearFailures(username)

    const account = await loadAccount(username)
    await sendSecurityCode(account.email, startSecondStep(username))
    res.json({ ok: true, maskedEmail: maskEmail(account.email) })
  })
)

router.post(
  '/resend-code',
  route(async (req, res) => {
    const username = str(req.body?.username).toLowerCase()
    if (!canResendCode(username)) {
      throw new HttpError(401, 'Sign in with your username and password again.')
    }
    const account = await loadAccount(username)
    await sendSecurityCode(account.email, startSecondStep(username))
    res.json({ ok: true })
  })
)

// Step 2: the emailed code. Creates the session cookie.
router.post(
  '/verify-code',
  route(async (req, res) => {
    const username = str(req.body?.username).toLowerCase()
    checkSecurityCode(username, req.body?.code)
    const account = await loadAccount(username)
    if (!account?.active) {
      clearSecondStep(username)
      throw new HttpError(401, 'This account is no longer active.')
    }
    const session = createSession(account)
    if (config.production) {
      res.cookie(SESSION_COOKIE, session.token, cookieOptions())
    }
    res.json({
      account: publicAccount(account),
      csrfToken: session.csrfToken,
      ...(config.production ? {} : { sessionToken: session.token }),
    })
  })
)

// Who am I? Used when the page loads, so a refresh keeps you signed in.
router.get(
  '/me',
  requireSession({ allowMustChangePassword: true }),
  route(async (req, res) => {
    res.json({ account: publicAccount(req.account), csrfToken: req.session.csrfToken })
  })
)

router.post(
  '/logout',
  requireSession({ allowMustChangePassword: true }),
  requireCsrf,
  (req, res) => {
    removeSession(req.session.token)
    if (config.production) {
      res.clearCookie(SESSION_COOKIE, { ...cookieOptions(), maxAge: undefined })
    }
    res.json({ ok: true })
  }
)

// Change password. The current password is required, except on the forced
// first-login change, where the user just proved it with the temporary
// password and the emailed code.
router.post(
  '/password',
  requireSession({ allowMustChangePassword: true }),
  requireCsrf,
  route(async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {}
    const me = req.account
    const row = await passwordHashFor(me.username)

    if (!me.mustChangePassword) {
      if (typeof currentPassword !== 'string' || !(await verifyPassword(currentPassword, row.password_hash))) {
        throw new HttpError(400, 'Current password is incorrect.')
      }
    }
    check(validatePassword(newPassword))
    if (await verifyPassword(newPassword, row.password_hash)) {
      throw new HttpError(400, 'Choose a password different from your current one.')
    }

    const hash = await hashPassword(newPassword)
    const table = me.role === 'admin' ? 'admin' : 'users'
    await q(`UPDATE ${table} SET password_hash = ?, must_change_password = FALSE WHERE username = ?`, [
      hash,
      me.username,
    ])
    // Sign out other devices; keep this one.
    removeSessionsFor(me.username)
    const session = createSession({ username: me.username, role: me.role })
    if (config.production) {
      res.cookie(SESSION_COOKIE, session.token, cookieOptions())
    }
    res.json({
      ok: true,
      csrfToken: session.csrfToken,
      ...(config.production ? {} : { sessionToken: session.token }),
    })
  })
)

// Public: request a staff or caretaker account (sections 5.1, 5.2).
router.post(
  '/account-requests',
  route(async (req, res) => {
    const body = req.body ?? {}
    const role = body.role
    if (role !== 'staff' && role !== 'caretaker') {
      throw new HttpError(400, 'Choose an account type.')
    }
    const address = body.mailingAddress ?? null
    check(
      validateName(body.firstName, 'First name'),
      validateName(body.lastName, 'Last name'),
      validateEmail(body.email),
      validatePhone(body.phone),
      role === 'caretaker' ? validateAddress(address) : null
    )

    const email = str(body.email)
    const emailLookup = lookupHash(email)
    // Accounts may share an email address (everyone signs in with a username),
    // so only an identical pending request (same name and email) is refused.
    const duplicate = await q(
      `SELECT 1 FROM account_requests
        WHERE first_name = ? AND last_name = ? AND email_lookup = ? AND status = 'pending'`,
      [str(body.firstName), str(body.lastName), emailLookup]
    )
    if (duplicate.length) {
      throw new HttpError(409, 'A request for this person with this email address is already waiting for review.')
    }

    const withAddress = role === 'caretaker'
    const result = await q(
      `INSERT INTO account_requests
         (first_name, last_name, role, email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        str(body.firstName),
        str(body.lastName),
        role,
        encrypt(email),
        emailLookup,
        encrypt(normalizePhone(body.phone)),
        withAddress ? encrypt(str(address.street)) : null,
        withAddress ? encrypt(str(address.city)) : null,
        withAddress ? address.state : null,
        withAddress ? encrypt(str(address.zip)) : null,
      ]
    )
    res.status(201).json({ ok: true, requestId: String(result.insertId) })
  })
)

// Staff or caretaker asks for their own account to be removed (archived).
router.post(
  '/removal-request',
  requireSession(),
  requireCsrf,
  route(async (req, res) => {
    const me = req.account
    if (me.role === 'admin') {
      throw new HttpError(400, 'The administrator account cannot be removed.')
    }
    const pending = await q(`SELECT 1 FROM remove_user_requests WHERE username = ? AND status = 'pending'`, [
      me.username,
    ])
    if (pending.length) {
      throw new HttpError(409, 'A removal request for your account is already pending.')
    }
    await q('INSERT INTO remove_user_requests (username, requested_by) VALUES (?, ?)', [me.username, me.username])
    res.status(201).json({ ok: true })
  })
)

export default router