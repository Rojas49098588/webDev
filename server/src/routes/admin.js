// Administrator routes (section 5.1). Every route here requires role admin.
import { Router } from 'express'
import { q, tx } from '../db.js'
import { encrypt, decrypt, lookupHash, hashPassword, generateTemporaryPassword, randomDigits } from '../crypto.js'
import { sendNewAccount } from '../mailer.js'
import { route } from '../middleware.js'
import { removeSessionsFor } from '../sessions.js'
import { nowInFacility } from '../time.js'
import { userFull, findUser, activeChildCounts, accountRequest } from '../models.js'
import {
  HttpError,
  check,
  str,
  validateEmail,
  validatePhone,
  normalizePhone,
  validateAddress,
  isAddressEmpty,
} from '../validation.js'

const router = Router()

// ---------- Users ----------

// All users. ?q= searches first name, last name, username, phone and email.
router.get(
  '/users',
  route(async (req, res) => {
    const counts = await activeChildCounts()
    const rows = await q('SELECT * FROM users ORDER BY last_name, first_name')
    let users = rows.map((row) => userFull(row, counts[row.username] ?? 0))
    const text = str(req.query.q).toLowerCase()
    if (text) {
      const digits = text.replace(/\D/g, '')
      users = users.filter(
        (u) =>
          u.firstName.toLowerCase().includes(text) ||
          u.lastName.toLowerCase().includes(text) ||
          u.username.includes(text) ||
          u.email.toLowerCase().includes(text) ||
          (digits.length >= 3 && u.phone.replace(/\D/g, '').includes(digits))
      )
    }
    res.json({ users })
  })
)

router.get(
  '/users/:username',
  route(async (req, res) => {
    const row = await findUser(req.params.username)
    if (!row) {
      throw new HttpError(404, 'User not found.')
    }
    const counts = await activeChildCounts()
    res.json({ user: userFull(row, counts[row.username] ?? 0) })
  })
)

// Only email, phone and mailing address can change (section 5.1).
router.patch(
  '/users/:username',
  route(async (req, res) => {
    const row = await findUser(req.params.username)
    if (!row) {
      throw new HttpError(404, 'User not found.')
    }
    const { email, phone, mailingAddress } = req.body ?? {}
    // Staff don't need an address (section 2.3); caretakers do (section 2.2).
    const skipAddress = row.role === 'staff' && isAddressEmpty(mailingAddress)
    check(validateEmail(email), validatePhone(phone), skipAddress ? null : validateAddress(mailingAddress))

    const emailLookup = lookupHash(str(email))
    const taken = await q('SELECT 1 FROM users WHERE email_lookup = ? AND active = TRUE AND username <> ?', [
      emailLookup,
      row.username,
    ])
    if (taken.length) {
      throw new HttpError(409, 'Another active account already uses this email address.')
    }

    await q(
      `UPDATE users SET email_enc = ?, email_lookup = ?, phone_enc = ?,
              street_enc = ?, city_enc = ?, state = ?, zip_enc = ?
        WHERE username = ?`,
      [
        encrypt(str(email)),
        emailLookup,
        encrypt(normalizePhone(phone)),
        skipAddress ? null : encrypt(str(mailingAddress.street)),
        skipAddress ? null : encrypt(str(mailingAddress.city)),
        skipAddress ? null : mailingAddress.state,
        skipAddress ? null : encrypt(str(mailingAddress.zip)),
        row.username,
      ]
    )
    const counts = await activeChildCounts()
    res.json({ user: userFull(await findUser(row.username), counts[row.username] ?? 0) })
  })
)

// ---------- Add-user queue ----------

router.get(
  '/account-requests',
  route(async (req, res) => {
    const rows = await q(`SELECT * FROM account_requests WHERE status = 'pending' ORDER BY submitted_at, request_id`)
    res.json({ requests: rows.map(accountRequest) })
  })
)

// Username = first initial + last name + 2 digits, unique (section 6).
async function generateUsername(firstName, lastName, conn) {
  const base = (firstName[0] + lastName).toLowerCase().replace(/[^a-z]/g, '').slice(0, 46)
  for (let attempt = 0; attempt < 200; attempt++) {
    const candidate = base + randomDigits(2)
    const taken = await q(
      'SELECT 1 FROM users WHERE username = ? UNION ALL SELECT 1 FROM admin WHERE username = ?',
      [candidate, candidate],
      conn
    )
    if (!taken.length) {
      return candidate
    }
  }
  throw new HttpError(409, `Every username ${base}00 to ${base}99 is taken.`)
}

async function pendingRequest(table, id, conn) {
  if (!/^\d+$/.test(String(id))) {
    throw new HttpError(404, 'Request not found.')
  }
  const rows = await q(`SELECT * FROM ${table} WHERE request_id = ? FOR UPDATE`, [Number(id)], conn)
  if (!rows[0]) {
    throw new HttpError(404, 'Request not found.')
  }
  if (rows[0].status !== 'pending') {
    throw new HttpError(409, `This request was already ${rows[0].status}.`)
  }
  return rows[0]
}

router.post(
  '/account-requests/:id/approve',
  route(async (req, res) => {
    const temporaryPassword = generateTemporaryPassword()
    const passwordHash = await hashPassword(temporaryPassword)

    const created = await tx(async (conn) => {
      const request = await pendingRequest('account_requests', req.params.id, conn)
      const emailTaken = await q('SELECT 1 FROM users WHERE email_lookup = ? AND active = TRUE', [request.email_lookup], conn)
      if (emailTaken.length) {
        throw new HttpError(409, 'An active account already uses this email address.')
      }
      const username = await generateUsername(request.first_name, request.last_name, conn)
      await q(
        `INSERT INTO users (username, first_name, last_name, role, password_hash, must_change_password,
                            email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc)
         VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?)`,
        [
          username,
          request.first_name,
          request.last_name,
          request.role,
          passwordHash,
          request.email_enc,
          request.email_lookup,
          request.phone_enc,
          request.street_enc,
          request.city_enc,
          request.state,
          request.zip_enc,
        ],
        conn
      )
      await q(
        `UPDATE account_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?, created_username = ?
          WHERE request_id = ?`,
        [req.account.username, nowInFacility(), username, request.request_id],
        conn
      )
      return { username, email: decrypt(request.email_enc), firstName: request.first_name, lastName: request.last_name }
    })

    // The temporary password goes only to the new user's email; it is never
    // sent to the admin's screen (section 6).
    await sendNewAccount(created.email, created.username, temporaryPassword)
    res.json({ ok: true, username: created.username, email: created.email })
  })
)

router.post(
  '/account-requests/:id/reject',
  route(async (req, res) => {
    await tx(async (conn) => {
      const request = await pendingRequest('account_requests', req.params.id, conn)
      await q(`UPDATE account_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE request_id = ?`, [
        req.account.username,
        nowInFacility(),
        request.request_id,
      ], conn)
    })
    res.json({ ok: true })
  })
)

// ---------- Remove-user queue ----------

router.get(
  '/remove-user-requests',
  route(async (req, res) => {
    const rows = await q(
      `SELECT * FROM remove_user_requests WHERE status = 'pending' ORDER BY submitted_at, request_id`
    )
    res.json({
      requests: rows.map((r) => ({
        id: String(r.request_id),
        userId: r.username,
        requestedBy: r.requested_by,
        submittedAt: r.submitted_at,
      })),
    })
  })
)

// The admin can also put a user in the remove queue from their profile.
router.post(
  '/remove-user-requests',
  route(async (req, res) => {
    const row = await findUser(str(req.body?.username))
    if (!row || !row.active) {
      throw new HttpError(404, 'Active user not found.')
    }
    const pending = await q(`SELECT 1 FROM remove_user_requests WHERE username = ? AND status = 'pending'`, [row.username])
    if (pending.length) {
      throw new HttpError(409, 'A removal request for this user is already pending.')
    }
    const result = await q('INSERT INTO remove_user_requests (username, requested_by) VALUES (?, ?)', [
      row.username,
      req.account.username,
    ])
    res.status(201).json({ ok: true, requestId: String(result.insertId) })
  })
)

// Archives the user: never deleted (section 5.1).
router.post(
  '/remove-user-requests/:id/approve',
  route(async (req, res) => {
    const username = await tx(async (conn) => {
      const request = await pendingRequest('remove_user_requests', req.params.id, conn)
      const children = await q(
        'SELECT first_name, last_name FROM children WHERE primary_caretaker = ? AND active = TRUE',
        [request.username],
        conn
      )
      if (children.length) {
        const names = children.map((c) => `${c.first_name} ${c.last_name}`).join(', ')
        throw new HttpError(
          409,
          `This user is the primary caretaker of ${names}. A child must be removed before their primary caretaker can be.`
        )
      }
      const now = nowInFacility()
      await q('UPDATE users SET active = FALSE, archived_at = ? WHERE username = ?', [now, request.username], conn)
      await q(
        `UPDATE remove_user_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE request_id = ?`,
        [req.account.username, now, request.request_id],
        conn
      )
      return request.username
    })
    removeSessionsFor(username)
    res.json({ ok: true })
  })
)

router.post(
  '/remove-user-requests/:id/reject',
  route(async (req, res) => {
    await tx(async (conn) => {
      const request = await pendingRequest('remove_user_requests', req.params.id, conn)
      await q(
        `UPDATE remove_user_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE request_id = ?`,
        [req.account.username, nowInFacility(), request.request_id],
        conn
      )
    })
    res.json({ ok: true })
  })
)

export default router
export { pendingRequest }
