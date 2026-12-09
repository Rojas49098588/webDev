// Checks that run before route handlers: who is calling (session), whether
// their role may use this route (RBAC), and the CSRF token.
import { q } from './db.js'
import { decrypt, safeEqual } from './crypto.js'
import { HttpError } from './validation.js'
import { getSession, removeSession, SESSION_COOKIE } from './sessions.js'
import { config } from './config.js'

// Wraps an async handler so a thrown error becomes a JSON error response.
export const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next)

// Loads the signed-in account fresh from the database on every request, so
// an archived user or a changed password takes effect immediately.
export async function loadAccount(username) {
  const users = await q(
    'SELECT username, role, first_name, last_name, email_enc, must_change_password, active FROM users WHERE username = ?',
    [username]
  )
  if (users[0]) {
    const u = users[0]
    return {
      username: u.username,
      role: u.role,
      firstName: u.first_name,
      lastName: u.last_name,
      email: decrypt(u.email_enc),
      mustChangePassword: Boolean(u.must_change_password),
      active: Boolean(u.active),
    }
  }
  const admins = await q('SELECT username, email_enc, must_change_password FROM admin WHERE username = ?', [username])
  if (admins[0]) {
    const a = admins[0]
    return {
      username: a.username,
      role: 'admin',
      firstName: null,
      lastName: null,
      email: decrypt(a.email_enc),
      mustChangePassword: Boolean(a.must_change_password),
      active: true,
    }
  }
  return null
}

// Requires a valid session. Sets req.session and req.account ("me").
export function requireSession({ allowMustChangePassword = false } = {}) {
  return route(async (req, res, next) => {
    const token = config.production 
    ? req.cookies?.[SESSION_COOKIE]
    : req.get('X-Session-Token')
    const session = getSession(token)
    if (!session) {
      throw new HttpError(401, 'Your session has expired. Please sign in again.')
    }
    const account = await loadAccount(session.username)
    if (!account || !account.active) {
      removeSession(token)
      throw new HttpError(401, 'This account is no longer active.')
    }
    if (account.mustChangePassword && !allowMustChangePassword) {
      throw new HttpError(403, 'You must choose a new password before continuing.')
    }
    req.session = session
    req.account = account
    next()
  })
}

// RBAC: only the listed roles may use the route (section 8).
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.account?.role)) {
      return next(new HttpError(403, 'You do not have permission to do that.'))
    }
    next()
  }
}

// CSRF: every request that changes something must echo the session's CSRF
// token in the X-CSRF-Token header. Another site can make the browser send
// our cookie, but it can't read the token, so it can't forge this header.
export function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next()
  }
  const sent = req.get('X-CSRF-Token') || ''
  if (!req.session || !safeEqual(sent, req.session.csrfToken)) {
    return next(new HttpError(403, 'Security check failed. Refresh the page and try again.'))
  }
  next()
}

export function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message })
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request was not valid JSON.' })
  }
  if (err?.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'That record already exists.' })
  }
  if (err?.sqlState === '45000') {
    return res.status(409).json({ error: err.sqlMessage })
  }
  // Unexpected: log the details on the server, send a generic message.
  console.error(err)
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' })
}