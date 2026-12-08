// Caretaker routes (section 5.2). Every route requires role caretaker, and
// every route about a child first checks that the caller is that child's
// primary caretaker. Being an authorized (non-primary) caretaker of a child
// gives no access to it (section 5.2, section 7).
import { Router } from 'express'
import { q, tx, toCents, fromCents } from '../db.js'
import { encrypt, lookupHash, randomDigits } from '../crypto.js'
import { route } from '../middleware.js'
import { nowInFacility } from '../time.js'
import { applyPayment } from '../services.js'
import {
  loadChildren,
  findChildRow,
  findUser,
  userFull,
  loadAddChildRequests,
  loadRemoveChildRequests,
  loadAttendance,
  loadPayments,
  authorizedCaretaker,
} from '../models.js'
import {
  HttpError,
  check,
  str,
  validateName,
  validateEmail,
  validatePhone,
  normalizePhone,
  validateAddress,
  validateChildDateOfBirth,
  validateMedication,
  validateAmount,
  validateCard,
} from '../validation.js'
import { decrypt } from '../crypto.js'

const router = Router()

// Returns the child's row if I am its primary caretaker; otherwise 404.
// (404, not 403, so a caretaker can't probe which child ids exist.)
async function myChild(req, id, { activeOnly = true } = {}) {
  const row = await findChildRow(id)
  if (!row || row.primary_caretaker !== req.account.username || (activeOnly && !row.active)) {
    throw new HttpError(404, 'Child not found.')
  }
  return row
}

router.get(
  '/me',
  route(async (req, res) => {
    res.json({ user: userFull(await findUser(req.account.username)) })
  })
)

// ---------- My children ----------

// ?q= matches first or last name (section 5.2).
router.get(
  '/children',
  route(async (req, res) => {
    let children = await loadChildren({
      where: 'c.primary_caretaker = ? AND c.active = TRUE',
      params: [req.account.username],
      caretakerContact: true,
    })
    const text = str(req.query.q).toLowerCase()
    if (text) {
      children = children.filter(
        (c) => c.firstName.toLowerCase().includes(text) || c.lastName.toLowerCase().includes(text)
      )
    }
    res.json({ children })
  })
)

router.get(
  '/children/:id',
  route(async (req, res) => {
    const row = await myChild(req, req.params.id)
    const [child] = await loadChildren({ where: 'c.child_id = ?', params: [row.child_id], caretakerContact: true })
    res.json({ child })
  })
)

// ---------- My requests ----------

router.get(
  '/requests',
  route(async (req, res) => {
    const me = req.account.username
    res.json({
      addChildRequests: await loadAddChildRequests({ where: `r.status = 'pending' AND r.requested_by = ?`, params: [me] }),
      removeChildRequests: await loadRemoveChildRequests({
        where: `r.status = 'pending' AND r.requested_by = ?`,
        params: [me],
      }),
    })
  })
)

router.post(
  '/add-child-requests',
  route(async (req, res) => {
    const { firstName, lastName, dateOfBirth } = req.body ?? {}
    const medications = Array.isArray(req.body?.medications) ? req.body.medications : []
    if (medications.length > 10) {
      throw new HttpError(400, 'Add at most 10 medications.')
    }
    check(
      validateName(firstName, 'First name'),
      validateName(lastName, 'Last name'),
      validateChildDateOfBirth(dateOfBirth),
      ...medications.map(validateMedication)
    )
    const me = req.account.username
    const first = str(firstName)
    const last = str(lastName)

    const requestId = await tx(async (conn) => {
      // Lock my user row so two quick submits can't both pass the duplicate check.
      await q('SELECT username FROM users WHERE username = ? FOR UPDATE', [me], conn)
      const pending = await q(
        `SELECT dob_enc FROM add_child_requests WHERE status = 'pending' AND requested_by = ?
            AND first_name = ? AND last_name = ?`,
        [me, first, last],
        conn
      )
      if (pending.some((r) => decrypt(r.dob_enc) === dateOfBirth)) {
        throw new HttpError(409, `You already have a pending request to admit ${first} ${last}.`)
      }
      const enrolled = await q(
        'SELECT dob_enc FROM children WHERE active = TRUE AND first_name = ? AND last_name = ?',
        [first, last],
        conn
      )
      if (enrolled.some((c) => decrypt(c.dob_enc) === dateOfBirth)) {
        throw new HttpError(409, `${first} ${last} is already enrolled.`)
      }
      const result = await q(
        'INSERT INTO add_child_requests (first_name, last_name, dob_enc, requested_by) VALUES (?, ?, ?, ?)',
        [first, last, encrypt(dateOfBirth), me],
        conn
      )
      for (const m of medications) {
        await q(
          `INSERT INTO add_child_request_medications (request_id, name_enc, dosage_enc, frequency_enc, instructions_enc)
           VALUES (?, ?, ?, ?, ?)`,
          [
            result.insertId,
            encrypt(str(m.name)),
            encrypt(str(m.dosage)),
            encrypt(str(m.frequency)),
            str(m.instructions) ? encrypt(str(m.instructions)) : null,
          ],
          conn
        )
      }
      return result.insertId
    })
    res.status(201).json({ ok: true, requestId: String(requestId) })
  })
)

router.post(
  '/remove-child-requests',
  route(async (req, res) => {
    const row = await myChild(req, req.body?.childId)
    const pending = await q(`SELECT 1 FROM remove_child_requests WHERE child_id = ? AND status = 'pending'`, [
      row.child_id,
    ])
    if (pending.length) {
      throw new HttpError(409, 'A removal request for this child is already pending.')
    }
    const result = await q('INSERT INTO remove_child_requests (child_id, requested_by) VALUES (?, ?)', [
      row.child_id,
      req.account.username,
    ])
    res.status(201).json({ ok: true, requestId: String(result.insertId) })
  })
)

// ---------- Authorized caretakers ----------

// Everyone I've added, with the children they're authorized for.
router.get(
  '/authorized-caretakers',
  route(async (req, res) => {
    const rows = await q(
      `SELECT a.*, l.child_id FROM authorized_caretakers a
         JOIN child_authorized_caretakers l ON l.caretaker_id = a.caretaker_id AND l.active = TRUE
         JOIN children c ON c.child_id = l.child_id AND c.active = TRUE
        WHERE a.added_by = ? ORDER BY a.last_name, a.first_name`,
      [req.account.username]
    )
    res.json({
      caretakers: rows.map((r) => ({ ...authorizedCaretaker(r, { withContact: true }), childId: String(r.child_id) })),
    })
  })
)

// A caretaker CT1 can view CT2 only if CT1 added CT2 (section 5.2).
router.get(
  '/authorized-caretakers/:id',
  route(async (req, res) => {
    const rows = await q('SELECT * FROM authorized_caretakers WHERE caretaker_id = ? AND added_by = ?', [
      Number(req.params.id) || 0,
      req.account.username,
    ])
    if (!rows[0]) {
      throw new HttpError(404, 'Caretaker not found.')
    }
    res.json({ caretaker: authorizedCaretaker(rows[0], { withContact: true }) })
  })
)

// No approval step. If I already added this person (same name and email)
// to another of my children, the same record is linked again.
router.post(
  '/children/:id/authorized-caretakers',
  route(async (req, res) => {
    const row = await myChild(req, req.params.id)
    const { firstName, lastName, email, phone, mailingAddress } = req.body ?? {}
    check(
      validateName(firstName, 'First name'),
      validateName(lastName, 'Last name'),
      validateEmail(email),
      validatePhone(phone),
      validateAddress(mailingAddress)
    )
    const first = str(firstName)
    const last = str(lastName)
    const me = (await findUser(req.account.username))
    if (first.toLowerCase() === me.first_name.toLowerCase() && last.toLowerCase() === me.last_name.toLowerCase()) {
      throw new HttpError(400, "You're already this child's primary caretaker.")
    }

    const caretakerId = await tx(async (conn) => {
      const onChild = await q(
        `SELECT 1 FROM child_authorized_caretakers l JOIN authorized_caretakers a ON a.caretaker_id = l.caretaker_id
          WHERE l.child_id = ? AND l.active = TRUE AND a.first_name = ? AND a.last_name = ?`,
        [row.child_id, first, last],
        conn
      )
      if (onChild.length) {
        throw new HttpError(409, 'This caretaker is already authorized for this child.')
      }
      const existing = await q(
        'SELECT caretaker_id FROM authorized_caretakers WHERE added_by = ? AND first_name = ? AND last_name = ? AND email_lookup = ?',
        [req.account.username, first, last, lookupHash(str(email))],
        conn
      )
      let id = existing[0]?.caretaker_id
      if (id) {
        // Same person: refresh their contact details.
        await q(
          `UPDATE authorized_caretakers SET phone_enc = ?, street_enc = ?, city_enc = ?, state = ?, zip_enc = ?
            WHERE caretaker_id = ?`,
          [
            encrypt(normalizePhone(phone)),
            encrypt(str(mailingAddress.street)),
            encrypt(str(mailingAddress.city)),
            mailingAddress.state,
            encrypt(str(mailingAddress.zip)),
            id,
          ],
          conn
        )
      } else {
        const created = await q(
          `INSERT INTO authorized_caretakers
             (first_name, last_name, email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc, added_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            first,
            last,
            encrypt(str(email)),
            lookupHash(str(email)),
            encrypt(normalizePhone(phone)),
            encrypt(str(mailingAddress.street)),
            encrypt(str(mailingAddress.city)),
            mailingAddress.state,
            encrypt(str(mailingAddress.zip)),
            req.account.username,
          ],
          conn
        )
        id = created.insertId
      }
      await q(
        `INSERT INTO child_authorized_caretakers (child_id, caretaker_id) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE active = TRUE, added_at = CURRENT_TIMESTAMP, removed_at = NULL`,
        [row.child_id, id],
        conn
      )
      return id
    })
    const created = await q('SELECT * FROM authorized_caretakers WHERE caretaker_id = ?', [caretakerId])
    res.status(201).json({ ok: true, caretaker: authorizedCaretaker(created[0], { withContact: true }) })
  })
)

// Ends the link; the person's record stays so past attendance still names them.
router.post(
  '/children/:id/authorized-caretakers/:caretakerId/remove',
  route(async (req, res) => {
    const row = await myChild(req, req.params.id)
    const result = await q(
      `UPDATE child_authorized_caretakers SET active = FALSE, removed_at = ?
        WHERE child_id = ? AND caretaker_id = ? AND active = TRUE`,
      [nowInFacility(), row.child_id, Number(req.params.caretakerId) || 0]
    )
    if (result.affectedRows === 0) {
      throw new HttpError(404, 'This caretaker is not authorized for this child.')
    }
    res.json({ ok: true })
  })
)

// ---------- Attendance and payments ----------

async function myChildIds(username) {
  const rows = await q('SELECT child_id FROM children WHERE primary_caretaker = ?', [username])
  return rows.map((r) => r.child_id)
}

router.get(
  '/attendance',
  route(async (req, res) => {
    if (req.query.childId) {
      const row = await myChild(req, req.query.childId, { activeOnly: false })
      return res.json({ records: await loadAttendance({ where: 'a.child_id = ?', params: [row.child_id] }) })
    }
    res.json({ records: await loadAttendance({ where: 'c.primary_caretaker = ?', params: [req.account.username] }) })
  })
)

router.get(
  '/payments',
  route(async (req, res) => {
    if (req.query.childId) {
      const row = await myChild(req, req.query.childId, { activeOnly: false })
      return res.json({ payments: await loadPayments({ where: 'p.child_id = ?', params: [row.child_id] }) })
    }
    res.json({ payments: await loadPayments({ where: 'c.primary_caretaker = ?', params: [req.account.username] }) })
  })
)

// Simulated card processor (section 7: "you can simulate the third-party
// software"). Card numbers ending in 0002 are declined, to test that path.
function authorizeCard(cardNumber) {
  if (cardNumber.endsWith('0002')) {
    return { approved: false, message: 'The card was declined by the card issuer.' }
  }
  return { approved: true, code: `SIM-${randomDigits(8)}` }
}

// Pays toward a child's balance. The amount goes to the oldest unpaid bill
// first. Card details are checked, then forgotten: only the last 4 digits
// are stored, and nothing about the card is logged.
router.post(
  '/children/:id/payments',
  route(async (req, res) => {
    const row = await myChild(req, req.params.id, { activeOnly: false })
    const { amount, card } = req.body ?? {}
    check(validateAmount(amount, 'Payment amount'), validateCard(card))
    const cardNumber = String(card.cardNumber).replace(/[\s-]/g, '')

    // Check the balance before contacting the card processor.
    const owed = await q(
      'SELECT COALESCE(SUM(amount_due - amount_paid), 0) AS owed FROM payment_records WHERE child_id = ?',
      [row.child_id]
    )
    if (toCents(amount) > toCents(owed[0].owed)) {
      throw new HttpError(400, `Payment can't be more than the balance owed ($${fromCents(toCents(owed[0].owed))}).`)
    }

    const auth = authorizeCard(cardNumber)
    if (!auth.approved) {
      throw new HttpError(402, auth.message)
    }
    const result = await tx((conn) =>
      applyPayment(conn, {
        childId: row.child_id,
        amountCents: toCents(amount),
        paidAt: nowInFacility(),
        paidBy: req.account.username,
        source: 'card',
        cardLast4: cardNumber.slice(-4),
        authorizationCode: auth.code,
      })
    )
    res.json({
      ok: true,
      authorizationCode: auth.code,
      remainingBalance: Number(fromCents(result.remainingCents)),
      payments: await loadPayments({ where: 'p.child_id = ?', params: [row.child_id] }),
    })
  })
)

export default router
export { myChildIds }
