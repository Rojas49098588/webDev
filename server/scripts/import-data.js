// Loads the class test data (TestData.xlsx) into the database.
//
//   npm run db:import -- "<path to TestData.xlsx>"                 skip children under 2
//   npm run db:import -- "<path to TestData.xlsx>" --include-under-2
//
// Every row goes through the same rules as the website (names, phones,
// addresses, ages, who may pick up a child, drop-off before pickup,
// payments applied to the oldest bill first). Rows that break a rule are
// fixed only when the fix is certain (a listed typo, extra spaces, a
// missing state that the ZIP code gives); anything else is skipped. Every
// fix and skip is written to server/import-report.txt.
//
// Every imported account gets the temporary password in IMPORT_TEMP_PASSWORD
// (server/.env) and must change it at first sign-in. The password is never
// printed. Run "npm run db:reset" first for a clean database.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import mysql from 'mysql2/promise'
import { config } from '../src/config.js'
import { encrypt, decrypt, lookupHash, hashPassword } from '../src/crypto.js'
import { resolvePickupPerson, checkAttendanceOrder, insertAttendance, applyPayment } from '../src/services.js'
import {
  validateName,
  validatePhone,
  normalizePhone,
  validateAddress,
  validatePassword,
  validateEmail,
  ageOn,
} from '../src/validation.js'
import { toCents, fromCents } from '../src/db.js'
import { todayInFacility } from '../src/time.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const file = process.argv.slice(2).find((a) => !a.startsWith('--'))
const includeUnder2 = process.argv.includes('--include-under-2')

if (!file || !fs.existsSync(file)) {
  console.error('Usage: npm run db:import -- "<path to TestData.xlsx>" [--include-under-2]')
  process.exit(1)
}
const tempPassword = process.env.IMPORT_TEMP_PASSWORD ?? ''
const passwordError = validatePassword(tempPassword)
if (passwordError) {
  console.error(`Set IMPORT_TEMP_PASSWORD in server/.env first. ${passwordError}`)
  process.exit(1)
}

// Optional: one real inbox for every imported account (IMPORT_EMAIL_INBOX in
// server/.env). Each account gets inbox+first.last@domain, which Gmail and
// most providers deliver to that inbox while keeping every address unique.
// Left empty, accounts get first.last@example.com, which reaches no one.
const emailInbox = (process.env.IMPORT_EMAIL_INBOX ?? '').trim().toLowerCase()
if (emailInbox && (validateEmail(emailInbox) || emailInbox.includes('+'))) {
  console.error('IMPORT_EMAIL_INBOX in server/.env must be one plain email address (no "+"), or empty.')
  process.exit(1)
}
const [inboxUser, inboxDomain] = emailInbox.split('@')
const makeEmail = (base) => (emailInbox ? `${inboxUser}+${base}@${inboxDomain}` : `${base}@example.com`)

// ---------- Report ----------

const report = { fixed: [], skipped: [], notes: [] }
const fixed = (msg) => report.fixed.push(msg)
const skipped = (msg) => report.skipped.push(msg)

// ---------- Known typos in the test data ----------
// Each maps a name as written to the person it clearly means. Listed here,
// not guessed, so every correction is visible and can be challenged.
const NAME_FIXES = {
  'Satiago Garcia': 'Santiago Garcia', // Camila's other caretaker
  'Beatric Lorenzo': 'Beatrice Lorenzo', // Juliana's primary caretaker
  'Juliyan Yu': 'Julian Yu', // attendance and payments
  'Julian Marcoa': 'Julian Marcos', // payments
  'Elaenor Davis': 'Eleanor Davis', // payments
  'Judy Smothson': 'Judy Smithson', // payments
}

const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ')

function person(first, last, where) {
  const raw = `${String(first ?? '')} ${String(last ?? '')}`
  const name = `${clean(first)} ${clean(last)}`
  if (raw !== name && raw.trim() !== '') {
    report.notes.push(`Trimmed extra spaces in "${raw.trim()}" (${where}).`)
  }
  if (NAME_FIXES[name]) {
    fixed(`${where}: "${name}" read as "${NAME_FIXES[name]}" (typo).`)
    return NAME_FIXES[name]
  }
  return name
}

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 }

// "Nov 01 2026" -> "2026-11-01"
function parseDate(value) {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10)
  }
  const m = /^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})$/.exec(clean(value))
  if (!m || !MONTHS[m[1]]) return null
  return `${m[3]}-${String(MONTHS[m[1]]).padStart(2, '0')}-${m[2].padStart(2, '0')}`
}

// "9:51AM" or "5:45 PM" -> "17:45:00"
function parseTime(value) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(clean(value))
  if (!m) return null
  let hour = Number(m[1]) % 12
  if (m[3].toUpperCase() === 'PM') hour += 12
  return `${String(hour).padStart(2, '0')}:${m[2]}:00`
}

// "4464 Whitman Ave, Seattle WA 98103" / "7721 57th Ave NE, Seattle 98115"
function parseAddress(text, who) {
  const value = clean(text)
  const m = /^(.+?),\s*([A-Za-z .'-]+?),?\s+(?:([A-Za-z]{2})\s+)?(\d{5})$/.exec(value)
  if (!m) return null
  let [, street, city, state, zip] = m
  if (!state) {
    if (/^98[0-9]|^99[0-4]/.test(zip)) {
      state = 'WA'
      fixed(`${who}: address "${value}" has no state; ZIP ${zip} is in Washington, so WA was used.`)
    } else {
      return null
    }
  }
  return { street: street.trim(), city: city.trim(), state: state.toUpperCase(), zip }
}

// ---------- Read the workbook ----------

const workbook = new ExcelJS.Workbook()
await workbook.xlsx.readFile(file)

function rows(sheetName, headerRows) {
  const sheet = workbook.getWorksheet(sheetName)
  if (!sheet) throw new Error(`The workbook has no "${sheetName}" sheet.`)
  const out = []
  sheet.eachRow((row, number) => {
    if (number <= headerRows) return
    const values = row.values.slice(1).map((v) => (v && typeof v === 'object' && 'result' in v ? v.result : v))
    if (values.some((v) => v !== null && v !== undefined && clean(v) !== '')) out.push({ number, values })
  })
  return out
}

// ---------- Import (one transaction: all or nothing) ----------

const conn = await mysql.createConnection({ ...config.db, dateStrings: true })
const run = (sql, params = []) => conn.execute(sql, params).then(([r]) => r)
await conn.beginTransaction()

try {
  const passwordHash = await hashPassword(tempPassword)
  const accounts = new Map() // "First Last" -> { username, role, email, phone, address }
  const createdUsernames = []

  async function uniqueUsername(first, last) {
    const base = (first[0] + last).toLowerCase().replace(/[^a-z]/g, '')
    for (let n = 1; n <= 99; n++) {
      const candidate = base + String(n).padStart(2, '0')
      const taken = await run('SELECT 1 FROM users WHERE username = ? UNION ALL SELECT 1 FROM admin WHERE username = ?', [candidate, candidate])
      if (!taken.length) return candidate
    }
    throw new Error(`No free username for ${first} ${last}.`)
  }

  async function addAccount(role, sheet, rowNumber, first, last, phone, addressText) {
    const name = person(first, last, `${sheet} row ${rowNumber}`)
    const [firstName, ...rest] = name.split(' ')
    const lastName = rest.join(' ')
    const where = `${sheet} row ${rowNumber} (${name})`
    const error = validateName(firstName, 'First name') || validateName(lastName, 'Last name') || validatePhone(phone)
    if (error) return skipped(`${where}: ${error}`)
    if (accounts.has(name)) return skipped(`${where}: a person with this name is already in the data.`)

    let address = null
    if (role === 'caretaker') {
      address = parseAddress(addressText, where)
      const addressError = address ? validateAddress(address) : `can't read the address "${clean(addressText)}".`
      if (addressError) return skipped(`${where}: ${addressError}`)
    }

    // The test data has no email addresses, but every account needs one for
    // the sign-in code. By default they use example.com, which is reserved for
    // examples, so nothing reaches a real person; IMPORT_EMAIL_INBOX sends
    // them all to one tester's inbox instead (see makeEmail).
    // Same name and phone as an existing account: this file was imported before.
    const sameName = await run('SELECT phone_enc FROM users WHERE first_name = ? AND last_name = ?', [firstName, lastName])
    if (sameName.some((u) => decrypt(u.phone_enc) === normalizePhone(phone))) {
      throw new Error(`${name} is already in the database. This data looks imported already; run "npm run db:reset" first.`)
    }
    const emailBase = `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z.]/g, '')
    let email = makeEmail(emailBase)
    for (let n = 2; (await run('SELECT 1 FROM users WHERE email_lookup = ?', [lookupHash(email)])).length; n++) {
      email = makeEmail(`${emailBase}${n}`)
    }
    if (email !== makeEmail(emailBase)) {
      report.notes.push(`${where}: another account already uses ${makeEmail(emailBase)}, so this one got ${email}.`)
    }

    const username = await uniqueUsername(firstName, lastName)
    await run(
      `INSERT INTO users (username, first_name, last_name, role, password_hash, must_change_password,
                          email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc)
       VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?)`,
      [
        username, firstName, lastName, role, passwordHash,
        encrypt(email), lookupHash(email), encrypt(normalizePhone(phone)),
        address ? encrypt(address.street) : null, address ? encrypt(address.city) : null,
        address?.state ?? null, address ? encrypt(address.zip) : null,
      ]
    )
    accounts.set(name, { username, role, email, phone: normalizePhone(phone), address, firstName, lastName })
    createdUsernames.push(`${username.padEnd(16)} ${role.padEnd(10)} ${name}`)
  }

  for (const { number, values } of rows('Staff', 1)) {
    await addAccount('staff', 'Staff', number, values[0], values[1], values[2])
  }
  for (const { number, values } of rows('CareTakers', 1)) {
    await addAccount('caretaker', 'CareTakers', number, values[0], values[1], values[2], values[3])
  }
  report.notes.push(`The test data has no email addresses. Each account got ${makeEmail('first.last')}.`)

  // ---------- Children ----------
  const children = new Map() // "First Last" -> { childId, primary }
  const today = todayInFacility()
  let current = null
  const childRows = rows('Children', 2)
  const pendingOthers = []

  for (const { number, values } of childRows) {
    const [cf, cl, dob, pf, pl, of, ol] = values
    if (clean(cf)) {
      current = null
      const name = person(cf, cl, `Children row ${number}`)
      const where = `Children row ${number} (${name})`
      const [firstName, ...rest] = name.split(' ')
      const dateOfBirth = parseDate(dob)
      if (!dateOfBirth) { skipped(`${where}: can't read the date of birth "${clean(dob)}".`); continue }
      const age = ageOn(dateOfBirth, today)
      if (age > 5 || dateOfBirth > today) { skipped(`${where}: age ${age} is outside 2 to 5.`); continue }
      if (age < 2) {
        if (!includeUnder2) {
          skipped(`${where}: born ${dateOfBirth}, so age ${age} today (${today}). Smart Children takes ages 2 to 5. ` +
            'Skipped with their attendance and payments (rerun with --include-under-2 to load them anyway).')
          continue
        }
        fixed(`${where}: age ${age} today, under the 2-to-5 rule; loaded because --include-under-2 was given.`)
      }
      const primaryName = person(pf, pl, `${where} primary caretaker`)
      const primary = accounts.get(primaryName)
      if (!primary || primary.role !== 'caretaker') {
        skipped(`${where}: primary caretaker "${primaryName}" is not in the CareTakers sheet.`)
        continue
      }
      const r = await run('INSERT INTO children (first_name, last_name, dob_enc, primary_caretaker) VALUES (?, ?, ?, ?)', [
        firstName, rest.join(' '), encrypt(dateOfBirth), primary.username,
      ])
      current = { childId: r.insertId, name, primary }
      children.set(name, current)
    }
    if (current && clean(of)) {
      pendingOthers.push({ child: current, name: person(of, ol, `Children row ${number}`), number })
    }
  }

  // Other caretakers become authorized caretakers added by the primary
  // caretaker, with the contact details from the CareTakers sheet.
  const authorizedIds = new Map() // "addedBy|First Last" -> caretaker_id
  for (const { child, name, number } of pendingOthers) {
    const where = `Children row ${number} (${child.name})`
    const info = accounts.get(name)
    if (!info || info.role !== 'caretaker') {
      skipped(`${where}: other caretaker "${name}" is not in the CareTakers sheet, so they can't be authorized.`)
      continue
    }
    if (name === `${child.primary.firstName} ${child.primary.lastName}`) {
      skipped(`${where}: "${name}" is already the primary caretaker.`)
      continue
    }
    const key = `${child.primary.username}|${name}`
    let id = authorizedIds.get(key)
    if (!id) {
      const a = info.address
      const r = await run(
        `INSERT INTO authorized_caretakers (first_name, last_name, email_enc, email_lookup, phone_enc, street_enc, city_enc, state, zip_enc, added_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [info.firstName, info.lastName, encrypt(info.email), lookupHash(info.email), encrypt(info.phone),
         encrypt(a.street), encrypt(a.city), a.state, encrypt(a.zip), child.primary.username]
      )
      id = r.insertId
      authorizedIds.set(key, id)
    }
    await run('INSERT IGNORE INTO child_authorized_caretakers (child_id, caretaker_id) VALUES (?, ?)', [child.childId, id])
  }

  // ---------- Attendance ----------
  const events = []
  let childName = null
  for (const { number, values } of rows('Attendance', 2)) {
    const [cf, cl, pf, pl, activity, date, time] = values
    if (clean(cf)) childName = person(cf, cl, `Attendance row ${number}`)
    const where = `Attendance row ${number} (${childName})`
    const day = parseDate(date)
    const clock = parseTime(time)
    const type = { 'drop off': 'drop-off', 'pick up': 'pickup' }[clean(activity).toLowerCase()]
    if (!day || !clock || !type) { skipped(`${where}: can't read "${clean(activity)} ${clean(date)} ${clean(time)}".`); continue }
    events.push({ number, where, childName, person: person(pf, pl, where), type, at: `${day} ${clock}` })
  }
  events.sort((a, b) => a.at.localeCompare(b.at) || (a.type === 'drop-off' ? -1 : 1))
  let attendanceCount = 0
  const skippedChildren = new Set()
  for (const e of events) {
    const child = children.get(e.childName)
    if (!child) { skippedChildren.add(e.childName); continue }
    if (e.at.slice(0, 10) > today) { skipped(`${e.where}: ${e.at} is in the future.`); continue }
    try {
      const [first, ...rest] = e.person.split(' ')
      const who = await resolvePickupPerson(child.childId, { firstName: first, lastName: rest.join(' ') }, conn)
      await checkAttendanceOrder(child.childId, e.type, e.at, conn)
      await insertAttendance(conn, { childId: child.childId, type: e.type, recordedAt: e.at, person: who, recordedBy: null })
      attendanceCount++
    } catch (error) {
      if (!error.status) throw error
      skipped(`${e.where}: ${e.type} by ${e.person} at ${e.at}: ${error.message}`)
    }
  }

  // ---------- Payments ----------
  const bills = []
  const payments = []
  childName = null
  for (const { number, values } of rows('Payment', 2)) {
    const [cf, cl, due, dueAmount, paidDate, paidAmount, balance] = values
    if (clean(cf)) childName = person(cf, cl, `Payment row ${number}`)
    const where = `Payment row ${number} (${childName})`
    const dueOn = parseDate(due)
    if (!dueOn || !(Number(dueAmount) > 0)) { skipped(`${where}: can't read the bill "${clean(due)} ${clean(dueAmount)}".`); continue }
    const bill = { where, childName, dueOn, amount: toCents(dueAmount), sheetBalance: balance, paidOn: null }
    bills.push(bill)
    if (clean(paidDate) || clean(paidAmount)) {
      const paidOn = parseDate(paidDate)
      if (!paidOn || !(Number(paidAmount) > 0)) { skipped(`${where}: can't read the payment "${clean(paidDate)} ${clean(paidAmount)}".`); continue }
      bill.paidOn = paidOn
      payments.push({ where, childName, paidOn, amount: toCents(paidAmount) })
    }
  }
  let billCount = 0
  for (const b of bills) {
    const child = children.get(b.childName)
    if (!child) { skippedChildren.add(b.childName); continue }
    await run('INSERT INTO payment_records (child_id, due_on, amount_due, created_by) VALUES (?, ?, ?, NULL)', [
      child.childId, b.dueOn, fromCents(b.amount),
    ])
    billCount++
  }
  payments.sort((a, b) => a.paidOn.localeCompare(b.paidOn))
  let paymentCount = 0
  for (const p of payments) {
    const child = children.get(p.childName)
    if (!child) continue
    try {
      await applyPayment(conn, {
        childId: child.childId, amountCents: p.amount, paidAt: `${p.paidOn} 12:00:00`,
        paidBy: child.primary.username, source: 'import', cardLast4: null, authorizationCode: 'IMPORTED',
      })
      paymentCount++
    } catch (error) {
      if (!error.status) throw error
      skipped(`${p.where}: payment of $${fromCents(p.amount)} on ${p.paidOn}: ${error.message}`)
    }
  }

  // Check the sheet's Balance column against the running balance the
  // oldest-bill-first rule produces, after each payment date.
  for (const [name, child] of children) {
    const childBills = bills.filter((b) => b.childName === name)
    const childPays = payments.filter((p) => p.childName === name)
    for (const b of childBills) {
      if (b.sheetBalance === null || b.sheetBalance === undefined || clean(b.sheetBalance) === '') continue
      const cutoff = b.paidOn ?? b.dueOn
      const owed = childBills.filter((x) => x.dueOn <= b.dueOn).reduce((s, x) => s + x.amount, 0)
      const paid = childPays.filter((x) => x.paidOn <= cutoff).reduce((s, x) => s + x.amount, 0)
      const running = owed - paid
      if (running !== toCents(b.sheetBalance)) {
        report.notes.push(`${b.where}: the sheet says balance ${b.sheetBalance}; bills due through ${b.dueOn} minus payments through ${cutoff} give ${fromCents(running)}.`)
      }
    }
  }

  for (const name of skippedChildren) {
    report.notes.push(`Attendance and payment rows for ${name} were not loaded because that child was skipped.`)
  }

  await conn.commit()

  const lines = [
    `Import of ${path.basename(file)} on ${new Date().toISOString()}`,
    '',
    `Loaded: ${createdUsernames.length} accounts, ${children.size} children, ${authorizedIds.size} authorized caretakers,`,
    `        ${attendanceCount} attendance records, ${billCount} bills, ${paymentCount} payments.`,
    '',
    `FIXED (${report.fixed.length})`, ...report.fixed.map((x) => `  - ${x}`), '',
    `SKIPPED (${report.skipped.length})`, ...report.skipped.map((x) => `  - ${x}`), '',
    `NOTES (${report.notes.length})`, ...report.notes.map((x) => `  - ${x}`), '',
    'ACCOUNTS (temporary password = IMPORT_TEMP_PASSWORD in server/.env; each must change it at first sign-in)',
    ...createdUsernames.map((x) => `  ${x}`),
  ]
  const reportPath = path.join(here, '..', 'import-report.txt')
  fs.writeFileSync(reportPath, lines.join('\n') + '\n')
  console.log(lines.slice(0, 5).join('\n'))
  console.log(`Fixed ${report.fixed.length}, skipped ${report.skipped.length}, notes ${report.notes.length}. Full report: ${reportPath}`)
} catch (error) {
  await conn.rollback()
  console.error(`Import failed, nothing was saved: ${error.message}`)
  process.exitCode = 1
} finally {
  await conn.end()
}
