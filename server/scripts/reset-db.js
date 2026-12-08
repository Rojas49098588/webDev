// npm run db:reset           -> drop and recreate every table, then load demo data
// npm run db:reset -- --empty -> tables + the predefined admin only
//
// WARNING: this erases everything in DB_NAME. It never touches other databases.
// With TEST_EMAIL set in server/.env, every demo email is that one address.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import mysql from 'mysql2/promise'
import { config } from '../src/config.js'
import { encrypt, lookupHash, hashPassword, randomToken } from '../src/crypto.js'
import { applyPayment, insertAttendance } from '../src/services.js'
import { emailFor } from './test-email.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const empty = process.argv.includes('--empty')

const { database, ...server } = config.db
if (!/^[A-Za-z0-9_]+$/.test(database)) {
  throw new Error('DB_NAME may only contain letters, numbers and underscores.')
}

const root = await mysql.createConnection({ ...server, multipleStatements: true })
await root.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`)
await root.end()

const conn = await mysql.createConnection({ ...config.db, multipleStatements: true, dateStrings: true })
await conn.query(fs.readFileSync(path.join(here, '..', 'schema.sql'), 'utf8'))
console.log(`Created tables in ${database}.`)

const run = (sql, params = []) => conn.execute(sql, params).then(([r]) => r)

// The predefined administrator (section 2.1). It must change this password
// at first sign-in.
await run('INSERT INTO admin (username, password_hash, email_enc, must_change_password) VALUES (?, ?, ?, TRUE)', [
  'admin',
  await hashPassword('Admin123'),
  encrypt(emailFor('admin@example.com')),
])

if (empty) {
  console.log('Loaded the admin account only.')
  await conn.end()
  process.exit(0)
}

// ---------- Demo data (same people as the old in-browser sample data) ----------

async function addUser(u) {
  await run(
    `INSERT INTO users (username, first_name, last_name, role, password_hash, must_change_password,
                        email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc)
     VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?)`,
    [
      u.username,
      u.firstName,
      u.lastName,
      u.role,
      // Accounts without a demo password get one nobody knows.
      await hashPassword(u.password ?? randomToken()),
      encrypt(emailFor(u.email)),
      lookupHash(emailFor(u.email)),
      encrypt(u.phone),
      u.address ? encrypt(u.address.street) : null,
      u.address ? encrypt(u.address.city) : null,
      u.address?.state ?? null,
      u.address ? encrypt(u.address.zip) : null,
    ]
  )
}

const dallas = (street) => ({ street, city: 'Dallas', state: 'TX', zip: '75205' })

await addUser({ username: 'jdoe15', firstName: 'Jane', lastName: 'Doe', role: 'caretaker', password: 'Caretaker123!',
  email: 'jane.doe@example.com', phone: '555-123-4567', address: dallas('123 Main Street') })
await addUser({ username: 'jsmith27', firstName: 'John', lastName: 'Smith', role: 'staff',
  email: 'john.smith@example.com', phone: '555-234-5678' })
await addUser({ username: 'sjohnson42', firstName: 'Sarah', lastName: 'Johnson', role: 'caretaker',
  email: 'sarah.johnson@example.com', phone: '555-345-6789', address: dallas('789 Pine Road') })
await addUser({ username: 'treed08', firstName: 'Taylor', lastName: 'Reed', role: 'staff', password: 'Staff123!',
  email: 'taylor.reed@example.com', phone: '555-678-1234' })
await addUser({ username: 'dmiller99', firstName: 'Dave', lastName: 'Miller', role: 'caretaker', password: 'Secondary123!',
  email: 'millerd@example.com', phone: '555-789-0123', address: dallas('88 Willow Lane') })

async function addChild(firstName, lastName, dob, primary, meds = []) {
  const r = await run('INSERT INTO children (first_name, last_name, dob_enc, primary_caretaker) VALUES (?, ?, ?, ?)', [
    firstName, lastName, encrypt(dob), primary,
  ])
  for (const m of meds) {
    await run('INSERT INTO medications (child_id, name_enc, dosage_enc, frequency_enc, instructions_enc) VALUES (?, ?, ?, ?, ?)', [
      r.insertId, encrypt(m[0]), encrypt(m[1]), encrypt(m[2]), encrypt(m[3]),
    ])
  }
  return r.insertId
}

const alex = await addChild('Alex', 'Doe', '2023-06-10', 'jdoe15', [
  ['Children’s Tylenol', '5 mL', 'As needed', 'Give for fever over 100.4°F.'],
  ['Allergy medication', '2.5 mL', 'Once daily', 'Give in the morning.'],
])
const emma = await addChild('Emma', 'Doe', '2024-02-20', 'jdoe15')
const michael = await addChild('Michael', 'Johnson', '2022-09-05', 'sjohnson42', [
  ['Inhaler', '2 puffs', 'As needed', 'Use for breathing difficulty.'],
])

// Dave Miller (who also has his own login) is authorized to pick up Alex.
const dave = await run(
  `INSERT INTO authorized_caretakers (first_name, last_name, email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc, added_by)
   VALUES ('Dave', 'Miller', ?, ?, ?, ?, ?, 'TX', ?, 'jdoe15')`,
  [encrypt(emailFor('millerd@example.com')), lookupHash(emailFor('millerd@example.com')), encrypt('555-789-0123'),
   encrypt('88 Willow Lane'), encrypt('Dallas'), encrypt('75205')]
)
await run('INSERT INTO child_authorized_caretakers (child_id, caretaker_id) VALUES (?, ?)', [alex, dave.insertId])

// Request queues
for (const [first, last, email, phone, role, street] of [
  ['Emily', 'Brown', 'emily.brown@example.com', '555-456-7890', 'caretaker', '100 Cedar Lane'],
  ['Michael', 'Williams', 'michael.williams@example.com', '555-567-8901', 'staff', null],
]) {
  await run(
    `INSERT INTO account_requests (first_name, last_name, role, email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [first, last, role, encrypt(emailFor(email)), lookupHash(emailFor(email)), encrypt(phone),
     street ? encrypt(street) : null, street ? encrypt('Dallas') : null, street ? 'TX' : null, street ? encrypt('75205') : null]
  )
}
await run(`INSERT INTO remove_user_requests (username, requested_by) VALUES ('jsmith27', 'jsmith27')`)
// Blocked on approval: Sarah Johnson is still Michael's primary caretaker.
await run(`INSERT INTO remove_user_requests (username, requested_by) VALUES ('sjohnson42', 'sjohnson42')`)

await run(`INSERT INTO add_child_requests (first_name, last_name, dob_enc, requested_by) VALUES ('Olivia', 'Brown', ?, 'jdoe15')`, [
  encrypt('2023-08-15'),
])
await run(`INSERT INTO add_child_requests (first_name, last_name, dob_enc, requested_by) VALUES ('Noah', 'Johnson', ?, 'sjohnson42')`, [
  encrypt('2024-01-10'),
])
await run(`INSERT INTO remove_child_requests (child_id, requested_by) VALUES (?, 'jdoe15')`, [emma])
// Blocked on approval: Jane Doe is not Michael's primary caretaker (section 5.3).
await run(`INSERT INTO remove_child_requests (child_id, requested_by) VALUES (?, 'jdoe15')`, [michael])

// Attendance
const jane = { kind: 'primary', id: 'jdoe15', firstName: 'Jane', lastName: 'Doe' }
await insertAttendance(conn, { childId: alex, type: 'drop-off', recordedAt: '2026-09-17 08:15:00', person: jane, recordedBy: 'treed08' })
await insertAttendance(conn, { childId: alex, type: 'pickup', recordedAt: '2026-09-17 16:45:00', person: jane, recordedBy: 'treed08' })
await insertAttendance(conn, { childId: emma, type: 'drop-off', recordedAt: '2026-09-17 08:30:00', person: jane, recordedBy: 'treed08' })

// Payments
await run(`INSERT INTO payment_records (child_id, due_on, amount_due, created_by) VALUES (?, '2026-09-01', 500, 'treed08')`, [alex])
await run(`INSERT INTO payment_records (child_id, due_on, amount_due, created_by) VALUES (?, '2026-09-01', 500, 'treed08')`, [emma])
await applyPayment(conn, {
  childId: alex, amountCents: 50000, paidAt: '2026-09-03 12:00:00', paidBy: 'jdoe15',
  source: 'card', cardLast4: '4242', authorizationCode: 'SIM-DEMO0001',
})

console.log('Loaded demo data. Demo sign-ins are listed in CLAUDE.md.')
await conn.end()
