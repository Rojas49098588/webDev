// Server-side input checks (section 7). The pages check the same things for
// quick feedback, but only these checks count: a request can be sent
// without the page. Each function returns an error message or null.
import { validateAddress, isAddressEmpty, formatAddress } from '../../src/utils/address.js'
import { todayInFacility } from './time.js'

export { validateAddress, isAddressEmpty, formatAddress }

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// Throws a 400 with the first error found.
export function check(...errors) {
  const first = errors.find(Boolean)
  if (first) {
    throw new HttpError(400, first)
  }
}

export function str(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

// At least 2 letters; letters, spaces, hyphens, apostrophes and periods only.
export function validateName(name, label = 'Name') {
  const value = str(name)
  if (value.replace(/[^A-Za-z]/g, '').length < 2) {
    return `${label}: must have at least 2 letters.`
  }
  if (value.length > 50 || !/^[A-Za-z][A-Za-z .'-]*$/.test(value)) {
    return `${label}: use letters only (spaces, hyphens, periods and apostrophes are allowed).`
  }
  return null
}

export function validateEmail(email) {
  const value = str(email)
  if (value.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return 'Enter a valid email address (name@example.com).'
  }
  return null
}

// Exactly 10 digits, first digit not 0. Dashes, spaces and brackets are ignored.
export function validatePhone(phone) {
  const digits = String(phone ?? '').replace(/[\s().-]/g, '')
  if (!/^[1-9]\d{9}$/.test(digits)) {
    return 'Phone number must be exactly 10 digits and cannot start with 0.'
  }
  return null
}

export function normalizePhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`
}

// A real calendar date written YYYY-MM-DD.
export function validateDate(value, label = 'Date') {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''))
  if (!match) {
    return `${label}: enter a date as YYYY-MM-DD.`
  }
  const [, y, m, d] = match.map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return `${label}: not a real date.`
  }
  return null
}

export function ageOn(dateOfBirth, onDate) {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number)
  const [ty, tm, td] = onDate.split('-').map(Number)
  let age = ty - by
  if (tm < bm || (tm === bm && td < bd)) {
    age -= 1
  }
  return age
}

// Smart Children cares for children aged 2 to 5 (section 1).
export function validateChildDateOfBirth(dateOfBirth) {
  const error = validateDate(dateOfBirth, 'Date of birth')
  if (error) {
    return error
  }
  const today = todayInFacility()
  if (dateOfBirth > today) {
    return 'Date of birth cannot be in the future.'
  }
  const age = ageOn(dateOfBirth, today)
  if (age < 2 || age > 5) {
    return `Smart Children cares for children aged 2 to 5. This child is ${age}.`
  }
  return null
}

// 6+ characters with an uppercase letter, a lowercase letter and a number (section 6).
export function validatePassword(password) {
  const value = typeof password === 'string' ? password : ''
  if (value.length < 6) return 'Password must be at least 6 characters.'
  if (value.length > 100) return 'Password must be 100 characters or fewer.'
  if (!/[A-Z]/.test(value)) return 'Password must contain at least one uppercase letter.'
  if (!/[a-z]/.test(value)) return 'Password must contain at least one lowercase letter.'
  if (!/[0-9]/.test(value)) return 'Password must contain at least one number.'
  return null
}

// Money: more than 0 (unless allowZero), at most 2 decimal places, under $100,000.
export function validateAmount(value, label = 'Amount', { allowZero = false } = {}) {
  const text = String(value ?? '').trim()
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) {
    return `${label}: enter a dollar amount with at most 2 decimal places.`
  }
  if (!allowZero && Number(text) <= 0) {
    return `${label}: must be more than $0.00.`
  }
  return null
}

export function validateText(value, label, { max = 200, required = true } = {}) {
  const text = str(value)
  if (required && !text) return `${label}: required.`
  if (text.length > max) return `${label}: must be ${max} characters or fewer.`
  return null
}

export function validateMedication(medication, index = 0) {
  const label = `Medication ${index + 1}`
  if (!medication || typeof medication !== 'object') {
    return `${label}: missing.`
  }
  return (
    validateText(medication.name, `${label} name`, { max: 100 }) ||
    validateText(medication.dosage, `${label} dosage`, { max: 50 }) ||
    validateText(medication.frequency, `${label} frequency`, { max: 50 }) ||
    validateText(medication.instructions, `${label} instructions`, { max: 300, required: false })
  )
}

// ---------- Credit card (section 7) ----------
// Name on card, exactly 16 digits that pass the Luhn checksum, an expiration
// date that hasn't passed, and a 3-digit security code.

function passesLuhn(digits) {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

export function validateCard(card) {
  const number = String(card?.cardNumber ?? '').replace(/[\s-]/g, '')
  if (!/^\d{16}$/.test(number)) {
    return 'Card number must be exactly 16 digits.'
  }
  if (!passesLuhn(number)) {
    return 'This card number is not valid. Check it for typos.'
  }
  const nameError = validateName(card?.nameOnCard, 'Name on card')
  if (nameError) {
    return nameError
  }
  const match = /^(\d{2})\s*\/\s*(\d{2})$/.exec(String(card?.expiration ?? '').trim())
  if (!match) {
    return 'Enter the expiration date as MM/YY.'
  }
  const month = Number(match[1])
  const year = 2000 + Number(match[2])
  if (month < 1 || month > 12) {
    return 'Expiration month must be 01 to 12.'
  }
  const [ty, tm] = todayInFacility().split('-').map(Number)
  if (year < ty || (year === ty && month < tm)) {
    return 'This card has expired.'
  }
  if (!/^\d{3}$/.test(String(card?.cvv ?? '').trim())) {
    return 'Security code must be 3 digits.'
  }
  return null
}
