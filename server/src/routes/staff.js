// Staff routes (section 5.3). Every route here requires role staff.
import { Router } from 'express'
import { q, tx, toCents, fromCents } from '../db.js'
import { route } from '../middleware.js'
import { nowInFacility } from '../time.js'
import { pendingRequest } from './admin.js'
import { decrypt } from '../crypto.js'
import { pickupPeople, resolvePickupPerson, checkAttendanceOrder, insertAttendance } from '../services.js'
import {
  loadChildren,
  findChildRow,
  userBrief,
  loadAddChildRequests,
  loadRemoveChildRequests,
  loadAttendance,
  loadPayments,
} from '../models.js'
import { HttpError, check, str, validateDate, validateAmount, validateText, validateChildDateOfBirth, validateName } from '../validation.js'

const router = Router()

async function childOr404(id) {
  const row = await findChildRow(id)
  if (!row) {
    throw new HttpError(404, 'Child not found.')
  }
  return row
}

// ---------- Children ----------

// ?q= matches first name, last name or date of birth (section 5.3).
router.get(
  '/children',
  route(async (req, res) => {
    let children = await loadChildren()
    const text = str(req.query.q).toLowerCase()
    if (text) {
      children = children.filter(
        (c) =>
          c.firstName.toLowerCase().includes(text) ||
          c.lastName.toLowerCase().includes(text) ||
          c.dateOfBirth.includes(text)
      )
    }
    res.json({ children })
  })
)

router.get(
  '/children/:id',
  route(async (req, res) => {
    const row = await childOr404(req.params.id)
    const [child] = await loadChildren({ where: 'c.child_id = ?', params: [row.child_id] })
    res.json({ child })
  })
)

// Names of caretakers with accounts, so staff can show who a child's primary
// caretaker is. No contact details.
router.get(
  '/caretakers',
  route(async (req, res) => {
    const rows = await q(`SELECT * FROM users WHERE role = 'caretaker' ORDER BY last_name, first_name`)
    res.json({ users: rows.map(userBrief) })
  })
)

router.get(
  '/children/:id/pickup-people',
  route(async (req, res) => {
    const row = await childOr404(req.params.id)
    res.json({ people: await pickupPeople(row.child_id) })
  })
)

// ---------- Add-child queue ----------

router.get(
  '/add-child-requests',
  route(async (req, res) => {
    res.json({ requests: await loadAddChildRequests({ where: `r.status = 'pending'` }) })
  })
)

// Re-checks everything about the child and the caretaker (section 5.3).
router.post(
  '/add-child-requests/:id/approve',
  route(async (req, res) => {
    const childId = await tx(async (conn) => {
      const request = await pendingRequest('add_child_requests', req.params.id, conn)
      const dateOfBirth = decrypt(request.dob_enc)
      check(
        validateName(request.first_name, 'First name'),
        validateName(request.last_name, 'Last name'),
        validateChildDateOfBirth(dateOfBirth)
      )
      const caretaker = (
        await q(`SELECT * FROM users WHERE username = ? AND role = 'caretaker' FOR UPDATE`, [request.requested_by], conn)
      )[0]
      if (!caretaker || !caretaker.active) {
        throw new HttpError(409, 'The caretaker who made this request no longer has an active account.')
      }
      if (!caretaker.street_enc) {
        throw new HttpError(409, "The caretaker's account is missing a mailing address.")
      }
      const sameName = await q(
        'SELECT dob_enc FROM children WHERE active = TRUE AND first_name = ? AND last_name = ?',
        [request.first_name, request.last_name],
        conn
      )
      if (sameName.some((c) => decrypt(c.dob_enc) === dateOfBirth)) {
        throw new HttpError(409, `${request.first_name} ${request.last_name} (born ${dateOfBirth}) is already enrolled.`)
      }

      const created = await q(
        'INSERT INTO children (first_name, last_name, dob_enc, primary_caretaker) VALUES (?, ?, ?, ?)',
        [request.first_name, request.last_name, request.dob_enc, request.requested_by],
        conn
      )
      await q(
        `INSERT INTO medications (child_id, name_enc, dosage_enc, frequency_enc, instructions_enc)
         SELECT ?, name_enc, dosage_enc, frequency_enc, instructions_enc
           FROM add_child_request_medications WHERE request_id = ?`,
        [created.insertId, request.request_id],
        conn
      )
      await q(
        `UPDATE add_child_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ?, created_child_id = ?
          WHERE request_id = ?`,
        [req.account.username, nowInFacility(), created.insertId, request.request_id],
        conn
      )
      return created.insertId
    })
    const [child] = await loadChildren({ where: 'c.child_id = ?', params: [childId] })
    res.json({ ok: true, child })
  })
)

router.post(
  '/add-child-requests/:id/reject',
  route(async (req, res) => {
    await tx(async (conn) => {
      const request = await pendingRequest('add_child_requests', req.params.id, conn)
      await q(`UPDATE add_child_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE request_id = ?`, [
        req.account.username,
        nowInFacility(),
        request.request_id,
      ], conn)
    })
    res.json({ ok: true })
  })
)

// ---------- Remove-child queue ----------

router.get(
  '/remove-child-requests',
  route(async (req, res) => {
    res.json({ requests: await loadRemoveChildRequests({ where: `r.status = 'pending'` }) })
  })
)

// Only a request from the child's primary caretaker can be approved (section 5.3).
// The child is archived, never deleted.
router.post(
  '/remove-child-requests/:id/approve',
  route(async (req, res) => {
    await tx(async (conn) => {
      const request = await pendingRequest('remove_child_requests', req.params.id, conn)
      const child = (await q('SELECT * FROM children WHERE child_id = ? FOR UPDATE', [request.child_id], conn))[0]
      if (!child.active) {
        throw new HttpError(409, 'This child has already been removed.')
      }
      if (request.requested_by !== child.primary_caretaker) {
        throw new HttpError(403, "Only the child's primary caretaker can request this child's removal.")
      }
      const now = nowInFacility()
      await q('UPDATE children SET active = FALSE, archived_at = ? WHERE child_id = ?', [now, child.child_id], conn)
      await q(
        `UPDATE remove_child_requests SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE request_id = ?`,
        [req.account.username, now, request.request_id],
        conn
      )
    })
    res.json({ ok: true })
  })
)

router.post(
  '/remove-child-requests/:id/reject',
  route(async (req, res) => {
    await tx(async (conn) => {
      const request = await pendingRequest('remove_child_requests', req.params.id, conn)
      await q(
        `UPDATE remove_child_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE request_id = ?`,
        [req.account.username, nowInFacility(), request.request_id],
        conn
      )
    })
    res.json({ ok: true })
  })
)

// ---------- Attendance ----------

// ?date=YYYY-MM-DD for one day, ?childId= for one child, neither for all.
router.get(
  '/attendance',
  route(async (req, res) => {
    if (req.query.date) {
      check(validateDate(req.query.date))
      return res.json({ records: await loadAttendance({ where: 'DATE(a.recorded_at) = ?', params: [req.query.date] }) })
    }
    if (req.query.childId) {
      const row = await childOr404(req.query.childId)
      return res.json({ records: await loadAttendance({ where: 'a.child_id = ?', params: [row.child_id] }) })
    }
    res.json({ records: await loadAttendance() })
  })
)

// The server sets the time and who recorded it; the page can't backdate.
router.post(
  '/attendance',
  route(async (req, res) => {
    const { childId, type, personId, medicationsReceived } = req.body ?? {}
    if (type !== 'drop-off' && type !== 'pickup') {
      throw new HttpError(400, 'Choose drop-off or pickup.')
    }
    const recordId = await tx(async (conn) => {
      const child = (await q('SELECT * FROM children WHERE child_id = ? FOR UPDATE', [Number(childId) || 0], conn))[0]
      if (!child) {
        throw new HttpError(404, 'Child not found.')
      }
      if (!child.active) {
        throw new HttpError(409, 'This child has been removed and cannot have attendance recorded.')
      }
      const person = await resolvePickupPerson(child.child_id, { personId }, conn)
      const recordedAt = nowInFacility()
      await checkAttendanceOrder(child.child_id, type, recordedAt, conn)
      return insertAttendance(conn, {
        childId: child.child_id,
        type,
        recordedAt,
        person,
        recordedBy: req.account.username,
        medicationsReceived,
      })
    })
    const [record] = await loadAttendance({ where: 'a.record_id = ?', params: [recordId] })
    res.status(201).json({ ok: true, record })
  })
)

// ---------- Payments ----------

router.get(
  '/payments',
  route(async (req, res) => {
    if (req.query.childId) {
      const row = await childOr404(req.query.childId)
      return res.json({ payments: await loadPayments({ where: 'p.child_id = ?', params: [row.child_id] }) })
    }
    res.json({ payments: await loadPayments() })
  })
)

router.post(
  '/payments',
  route(async (req, res) => {
    const { childId, dueOn, amountDue, notes } = req.body ?? {}
    const child = await childOr404(childId)
    if (!child.active) {
      throw new HttpError(409, 'This child has been removed.')
    }
    check(
      validateDate(dueOn, 'Due date'),
      validateAmount(amountDue, 'Amount due'),
      validateText(notes, 'Notes', { max: 500, required: false })
    )
    const result = await q(
      'INSERT INTO payment_records (child_id, due_on, amount_due, notes, created_by) VALUES (?, ?, ?, ?, ?)',
      [child.child_id, dueOn, fromCents(toCents(amountDue)), str(notes) || null, req.account.username]
    )
    const [record] = await loadPayments({ where: 'p.payment_id = ?', params: [result.insertId] })
    res.status(201).json({ ok: true, record })
  })
)

// Change a bill's due date, amount or notes. Payments already made stay;
// the amount due can't drop below what was already paid (section 4: records
// are never deleted).
router.patch(
  '/payments/:id',
  route(async (req, res) => {
    const { dueOn, amountDue, notes } = req.body ?? {}
    check(
      validateDate(dueOn, 'Due date'),
      validateAmount(amountDue, 'Amount due'),
      validateText(notes, 'Notes', { max: 500, required: false })
    )
    const id = Number(req.params.id) || 0
    await tx(async (conn) => {
      const record = (await q('SELECT * FROM payment_records WHERE payment_id = ? FOR UPDATE', [id], conn))[0]
      if (!record) {
        throw new HttpError(404, 'Payment record not found.')
      }
      if (toCents(amountDue) < toCents(record.amount_paid)) {
        throw new HttpError(400, `Amount due can't be less than the $${fromCents(toCents(record.amount_paid))} already paid.`)
      }
      await q(
        `UPDATE payment_records SET due_on = ?, amount_due = ?, notes = ?, updated_by = ?, updated_at = ?
          WHERE payment_id = ?`,
        [dueOn, fromCents(toCents(amountDue)), str(notes) || null, req.account.username, nowInFacility(), id],
        conn
      )
    })
    const [record] = await loadPayments({ where: 'p.payment_id = ?', params: [id] })
    res.json({ ok: true, record })
  })
)

export default router
