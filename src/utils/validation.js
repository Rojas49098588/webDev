import cardValidator from 'card-validator'

export function validateName(name) {
  if (!name || name.replace(/[^a-zA-Z]/g, '').length < 2) {
    return 'Must have at least 2 alphabetic characters'
  }
  return null
}

export function validateDateOfBirth(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString || '')
  if (!match) {
    return 'Enter a valid date (YYYY-MM-DD)'
  }

  const [, yearStr, monthStr, dayStr] = match
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  const date = new Date(year, month - 1, day)

  const isRealDate =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day

  if (!isRealDate) {
    return 'Enter a valid date'
  }
  if (date.getTime() > Date.now()) {
    return 'Date of birth cannot be in the future'
  }
  return null
}

// The center accepts 16-digit cards with a 3-digit CVV (the server applies
// the same rule). card-validator supplies the expiry check and the brand
// name shown next to the card number.
const CARD_DIGITS = 16
const CVV_DIGITS = 3

export function getCardBrand(cardNumber) {
  const { card } = cardValidator.number(cardNumber || '')
  return card
    ? {
        name: card.niceType,
        codeName: card.code.name,
        codeSize: CVV_DIGITS,
      }
    : null
}

// Groups the digits 4-4-4-4 and stops at 16.
export function formatCardNumber(value) {
  const digits = (value || '').replace(/\D/g, '').slice(0, CARD_DIGITS)
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ')
}

export function validateCardNumber(cardNumber) {
  const digits = (cardNumber || '').replace(/[\s-]/g, '')
  if (!digits) {
    return 'Enter the card number.'
  }
  if (!/^\d+$/.test(digits)) {
    return 'Card number can only contain digits.'
  }

  if (digits.length !== CARD_DIGITS) {
    return `Card number must be ${CARD_DIGITS} digits.`
  }
  if (!luhn(digits)) {
    return 'This card number is not valid. Check it for typos.'
  }
  return null
}

export function validateExpiration(expiration) {
  const value = (expiration || '').trim()
  if (!value) {
    return 'Enter the expiration date.'
  }
  if (!cardValidator.expirationDate(value).isValid) {
    return /^\d{1,2}\s*\/\s*\d{2,4}$/.test(value)
      ? 'Card has expired or the expiration date is not valid.'
      : 'Enter expiration as MM/YY.'
  }
  return null
}

function luhn(digits) {
  let sum = 0
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

export function validateCVV(cvv) {
  if (!new RegExp(`^\\d{${CVV_DIGITS}}$`).test((cvv || '').trim())) {
    return `Enter the ${CVV_DIGITS}-digit security code.`
  }
  return null
}

export function validateEmail(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email || '').trim())) {
    return 'Enter a valid email address (name@example.com)'
  }
  return null
}

export function validatePhone(phone) {
  const digits = (phone || '').replace(/\D/g, '')
  if (!/^[1-9]\d{9}$/.test(digits)) {
    return 'Phone number must be exactly 10 digits and cannot start with 0'
  }
  return null
}

export function formatPhone(phone) {
  const digits = (phone || '').replace(/\D/g, '').slice(0, 10)
  if (!digits) {
    return ''
  }
  if (digits.length < 3) {
    return `(${digits}`
  }
  if (digits.length === 3) {
    return `(${digits})`
  }
  if (digits.length <= 6) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3)}`
  }
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}
