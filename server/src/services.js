// Rules shared by the API routes and the test-data import, so imported
// records pass exactly the same checks as records entered on the website.
import { q, toCents, fromCents } from './db.js'
import { HttpError } from './validation.js'

// ---------- Who may drop off / pick up a child ----------

// Everyone allowed to drop off or pick up a child: the primary caretaker plus
// active authorized caretakers. Each has { kind, id, firstName, lastName }.
export async function pickupPeople(childId, conn) {
  const primary = await q(
    `SELECT u.username, u.first_name, u.last_name FROM children c
       JOIN users u ON u.username = c.primary_caretaker
      WHERE c.child_id = ? AND u.active = TRUE`,
    [childId],
    conn
  )
  const authorized = await q(
    `SELECT a.caretaker_id, a.first_name, a.last_name FROM child_authorized_caretakers l
       JOIN authorized_caretakers a ON a.caretaker_id = l.caretaker_id
      WHERE l.child_id = ? AND l.active = TRUE`,
    [childId],
    conn
  )
  return [
    ...primary.map((p) => ({ kind: 'primary', id: p.username, firstName: p.first_name, lastName: p.last_name })),
    ...authorized.map((a) => ({
      kind: 'authorized',
      id: String(a.caretaker_id),
      firstName: a.first_name,
      lastName: a.last_name,
    })),
  ]
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

// Finds the person by id (from the website's list) or by first + last name
// (from the import). Throws 403 if they aren't authorized for this child.
export async function resolvePickupPerson(childId, { personId, firstName, lastName }, conn) {
  const people = await pickupPeople(childId, conn)
  const match = personId
    ? people.find((p) => p.id === String(personId))
    : people.find((p) => same(p.firstName, firstName ?? '') && same(p.lastName, lastName ?? ''))
  if (!match) {
    throw new HttpError(403, 'This person is not an authorized caretaker for this child.')
  }
  return match
}

// A drop-off must come before a pickup on the same day, and a child can't be
// dropped off twice without being picked up in between.
export async function checkAttendanceOrder(childId, type, recordedAt, conn) {
  const day = recordedAt.slice(0, 10)
  const last = await q(
    `SELECT type FROM attendance_records
      WHERE child_id = ? AND DATE(recorded_at) = ? AND recorded_at <= ?
      ORDER BY recorded_at DESC, record_id DESC LIMIT 1`,
    [childId, day, recordedAt],
    conn
  )
  const lastType = last[0]?.type
  if (type === 'pickup' && lastType !== 'drop-off') {
    throw new HttpError(409, 'This child has not been dropped off yet today.')
  }
  if (type === 'drop-off' && lastType === 'drop-off') {
    throw new HttpError(409, 'This child is already checked in. Record a pickup first.')
  }
}

export async function insertAttendance(conn, { childId, type, recordedAt, person, recordedBy, medicationsReceived }) {
  const result = await q(
    `INSERT INTO attendance_records
       (child_id, type, recorded_at, person_first_name, person_last_name,
        caretaker_username, authorized_caretaker_id, recorded_by, medications_received)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      childId,
      type,
      recordedAt,
      person.firstName,
      person.lastName,
      person.kind === 'primary' ? person.id : null,
      person.kind === 'authorized' ? Number(person.id) : null,
      recordedBy,
      type === 'drop-off' && typeof medicationsReceived === 'boolean' ? medicationsReceived : null,
    ],
    conn
  )
  return result.insertId
}

// ---------- Payments ----------

// Applies a payment to the child's bills, oldest due date first. Must run
// inside a transaction (conn). The bills are locked (FOR UPDATE) so two
// payments made at the same moment can't both use the same balance.
// Returns { transactionId, remainingCents }.
export async function applyPayment(conn, { childId, amountCents, paidAt, paidBy, source, cardLast4, authorizationCode }) {
  const open = await q(
    `SELECT payment_id, amount_due, amount_paid FROM payment_records
      WHERE child_id = ? AND amount_paid < amount_due
      ORDER BY due_on, payment_id FOR UPDATE`,
    [childId],
    conn
  )
  const owed = open.reduce((sum, r) => sum + toCents(r.amount_due) - toCents(r.amount_paid), 0)
  if (amountCents <= 0) {
    throw new HttpError(400, 'Payment must be more than $0.00.')
  }
  if (amountCents > owed) {
    throw new HttpError(400, `Payment can't be more than the balance owed ($${fromCents(owed)}).`)
  }

  const result = await q(
    `INSERT INTO payment_transactions (child_id, amount, paid_at, paid_by, source, card_last4, authorization_code)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [childId, fromCents(amountCents), paidAt, paidBy, source, cardLast4 ?? null, authorizationCode],
    conn
  )
  const transactionId = result.insertId

  let left = amountCents
  for (const bill of open) {
    if (left === 0) break
    const part = Math.min(left, toCents(bill.amount_due) - toCents(bill.amount_paid))
    await q('INSERT INTO payment_allocations (transaction_id, payment_id, amount) VALUES (?, ?, ?)', [
      transactionId,
      bill.payment_id,
      fromCents(part),
    ], conn)
    await q('UPDATE payment_records SET amount_paid = amount_paid + ?, paid_on = ? WHERE payment_id = ?', [
      fromCents(part),
      paidAt.slice(0, 10),
      bill.payment_id,
    ], conn)
    left -= part
  }
  return { transactionId, remainingCents: owed - amountCents }
}
