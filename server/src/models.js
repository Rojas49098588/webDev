// Reads rows, decrypts them and shapes them the way the pages expect.
// This is the only file that turns *_enc columns back into text, so it's
// also where each role's view of the data is limited (for example, staff
// see authorized caretakers' names but not their contact details).
import { q, toCents, fromCents } from './db.js'
import { decrypt } from './crypto.js'
import { formatAddress } from './validation.js'

const n = (value) => Number(fromCents(toCents(value)))

// Placeholders for "WHERE x IN (?, ?, ?)".
export function inList(values) {
  return values.length ? values.map(() => '?').join(', ') : 'NULL'
}

function addressOf(row) {
  if (!row.street_enc) {
    return null
  }
  return {
    street: decrypt(row.street_enc),
    city: decrypt(row.city_enc),
    state: row.state,
    zip: decrypt(row.zip_enc),
  }
}

// ---------- Users ----------

// Full profile; admin only, or a user's own profile.
export function userFull(row, activeChildCount = 0) {
  const address = addressOf(row)
  return {
    id: row.username,
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    email: decrypt(row.email_enc),
    phone: decrypt(row.phone_enc),
    address,
    mailingAddress: address ? formatAddress(address) : '',
    active: Boolean(row.active),
    activeChildCount: Number(activeChildCount),
  }
}

// Name and username only; what staff and caretakers may see of other users.
export function userBrief(row) {
  return {
    id: row.username,
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    active: Boolean(row.active),
  }
}

export async function findUser(username) {
  const rows = await q('SELECT * FROM users WHERE username = ?', [username])
  return rows[0] ?? null
}

export async function activeChildCounts() {
  const rows = await q(
    'SELECT primary_caretaker, COUNT(*) AS n FROM children WHERE active = TRUE GROUP BY primary_caretaker'
  )
  return Object.fromEntries(rows.map((r) => [r.primary_caretaker, Number(r.n)]))
}

// ---------- Children ----------

function medication(row) {
  return {
    id: String(row.medication_id ?? row.id),
    name: decrypt(row.name_enc),
    dosage: decrypt(row.dosage_enc),
    frequency: decrypt(row.frequency_enc),
    instructions: decrypt(row.instructions_enc) ?? '',
  }
}

export function authorizedCaretaker(row, { withContact }) {
  const base = {
    id: String(row.caretaker_id),
    firstName: row.first_name,
    lastName: row.last_name,
  }
  if (!withContact) {
    return base
  }
  const address = addressOf(row)
  return {
    ...base,
    email: decrypt(row.email_enc),
    phone: decrypt(row.phone_enc),
    address,
    mailingAddress: formatAddress(address),
    addedBy: row.added_by,
  }
}

// Loads children with their medications and active authorized caretakers.
// where/params narrow the children query, e.g. 'c.primary_caretaker = ?'.
export async function loadChildren({ where = '1 = 1', params = [], caretakerContact = false } = {}) {
  const rows = await q(`SELECT c.* FROM children c WHERE ${where} ORDER BY c.last_name, c.first_name`, params)
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map((r) => r.child_id)
  const meds = await q(
    `SELECT * FROM medications WHERE child_id IN (${inList(ids)}) ORDER BY medication_id`,
    ids
  )
  const links = await q(
    `SELECT l.child_id, a.* FROM child_authorized_caretakers l
       JOIN authorized_caretakers a ON a.caretaker_id = l.caretaker_id
      WHERE l.active = TRUE AND l.child_id IN (${inList(ids)})
      ORDER BY a.last_name, a.first_name`,
    ids
  )
  return rows.map((row) => ({
    id: String(row.child_id),
    firstName: row.first_name,
    lastName: row.last_name,
    dateOfBirth: decrypt(row.dob_enc),
    primaryCaretakerId: row.primary_caretaker,
    active: Boolean(row.active),
    medications: meds.filter((m) => m.child_id === row.child_id).map(medication),
    authorizedCaretakers: links
      .filter((l) => l.child_id === row.child_id)
      .map((l) => authorizedCaretaker(l, { withContact: caretakerContact })),
  }))
}

export async function findChildRow(childId) {
  if (!/^\d+$/.test(String(childId))) {
    return null
  }
  const rows = await q('SELECT * FROM children WHERE child_id = ?', [Number(childId)])
  return rows[0] ?? null
}

// ---------- Requests ----------

export function accountRequest(row) {
  const address = addressOf(row)
  return {
    id: String(row.request_id),
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    email: decrypt(row.email_enc),
    phone: decrypt(row.phone_enc),
    mailingAddress: address ? formatAddress(address) : '',
    status: row.status,
    submittedAt: row.submitted_at,
  }
}

export async function loadAddChildRequests({ where = '1 = 1', params = [] } = {}) {
  const rows = await q(
    `SELECT r.*, u.first_name AS ct_first, u.last_name AS ct_last
       FROM add_child_requests r JOIN users u ON u.username = r.requested_by
      WHERE ${where} ORDER BY r.submitted_at, r.request_id`,
    params
  )
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map((r) => r.request_id)
  const meds = await q(
    `SELECT * FROM add_child_request_medications WHERE request_id IN (${inList(ids)}) ORDER BY id`,
    ids
  )
  return rows.map((row) => ({
    id: String(row.request_id),
    firstName: row.first_name,
    lastName: row.last_name,
    dateOfBirth: decrypt(row.dob_enc),
    primaryCaretakerId: row.requested_by,
    primaryCaretakerName: `${row.ct_first} ${row.ct_last}`,
    medications: meds.filter((m) => m.request_id === row.request_id).map(medication),
    status: row.status,
    submittedAt: row.submitted_at,
  }))
}

export async function loadRemoveChildRequests({ where = '1 = 1', params = [] } = {}) {
  const rows = await q(
    `SELECT r.*, c.first_name AS child_first, c.last_name AS child_last, c.primary_caretaker,
            u.first_name AS by_first, u.last_name AS by_last
       FROM remove_child_requests r
       JOIN children c ON c.child_id = r.child_id
       JOIN users u ON u.username = r.requested_by
      WHERE ${where} ORDER BY r.submitted_at, r.request_id`,
    params
  )
  return rows.map((row) => ({
    id: String(row.request_id),
    childId: String(row.child_id),
    childFirstName: row.child_first,
    childLastName: row.child_last,
    requestedByUserId: row.requested_by,
    requestedByName: `${row.by_first} ${row.by_last}`,
    fromPrimaryCaretaker: row.requested_by === row.primary_caretaker,
    status: row.status,
    submittedAt: row.submitted_at,
  }))
}

// ---------- Attendance ----------

export async function loadAttendance({ where = '1 = 1', params = [] } = {}) {
  const rows = await q(
    `SELECT a.*, c.first_name AS child_first, c.last_name AS child_last
       FROM attendance_records a JOIN children c ON c.child_id = a.child_id
      WHERE ${where} ORDER BY a.recorded_at DESC, a.record_id DESC`,
    params
  )
  return rows.map((row) => ({
    id: String(row.record_id),
    type: row.type,
    dateTime: row.recorded_at.replace(' ', 'T'),
    childId: String(row.child_id),
    childFirstName: row.child_first,
    childLastName: row.child_last,
    caretakerId: row.caretaker_username ?? String(row.authorized_caretaker_id),
    caretakerFirstName: row.person_first_name,
    caretakerLastName: row.person_last_name,
    recordedBy: row.recorded_by,
    medicationsReceived: row.medications_received === null ? null : Boolean(row.medications_received),
  }))
}

// ---------- Payments ----------

export async function loadPayments({ where = '1 = 1', params = [] } = {}) {
  const rows = await q(
    `SELECT p.*, c.first_name AS child_first, c.last_name AS child_last, c.primary_caretaker,
            u.first_name AS ct_first, u.last_name AS ct_last
       FROM payment_records p
       JOIN children c ON c.child_id = p.child_id
       JOIN users u ON u.username = c.primary_caretaker
      WHERE ${where} ORDER BY p.due_on DESC, p.payment_id DESC`,
    params
  )
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map((r) => r.payment_id)
  // Each bill lists the parts of payments that were applied to it.
  const transactions = await q(
    `SELECT a.payment_id, a.amount, t.transaction_id, t.paid_at, t.paid_by, t.source,
            t.card_last4, t.authorization_code, t.amount AS transaction_amount
       FROM payment_allocations a JOIN payment_transactions t ON t.transaction_id = a.transaction_id
      WHERE a.payment_id IN (${inList(ids)}) ORDER BY t.paid_at, t.transaction_id`,
    ids
  )
  return rows.map((row) => ({
    id: String(row.payment_id),
    childId: String(row.child_id),
    childFirstName: row.child_first,
    childLastName: row.child_last,
    primaryCaretakerId: row.primary_caretaker,
    primaryCaretakerFirstName: row.ct_first,
    primaryCaretakerLastName: row.ct_last,
    dueOn: row.due_on,
    amountDue: n(row.amount_due),
    amountPaid: n(row.amount_paid),
    balance: Number(fromCents(toCents(row.amount_due) - toCents(row.amount_paid))),
    paidOn: row.paid_on,
    notes: row.notes ?? '',
    transactions: transactions
      .filter((t) => t.payment_id === row.payment_id)
      .map((t) => ({
        id: String(t.transaction_id),
        amount: n(t.amount), // the part applied to this bill
        transactionAmount: n(t.transaction_amount),
        paidAt: t.paid_at.replace(' ', 'T'),
        paidBy: t.paid_by,
        source: t.source,
        cardLast4: t.card_last4,
        authorizationCode: t.authorization_code,
      })),
  }))
}

// Outstanding balance for each child: sum of (amount due - amount paid).
export async function childBalances(childIds) {
  if (!childIds.length) {
    return {}
  }
  const rows = await q(
    `SELECT child_id, SUM(amount_due - amount_paid) AS balance FROM payment_records
      WHERE child_id IN (${inList(childIds)}) GROUP BY child_id`,
    childIds
  )
  return Object.fromEntries(rows.map((r) => [String(r.child_id), n(r.balance)]))
}
