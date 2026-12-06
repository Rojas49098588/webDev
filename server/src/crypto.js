// Encryption for personal data stored in the database (section 8), password
// hashing, and random codes.
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { config } from './config.js'

// ---------- AES-256-GCM for personal data ----------
// Stored as "v1:<iv>:<auth tag>:<ciphertext>" in base64. GCM also detects
// tampering: a changed value fails to decrypt instead of returning garbage.

export function encrypt(plain) {
  if (plain === null || plain === undefined) {
    return null
  }
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', config.dataKey, iv)
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', iv.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':')
}

export function decrypt(stored) {
  if (stored === null || stored === undefined) {
    return null
  }
  const [version, iv, tag, data] = String(stored).split(':')
  if (version !== 'v1') {
    throw new Error('Unknown encryption format')
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.dataKey, Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
}

// Keyed hash used to look up an email without decrypting every row.
// A different key than the encryption key is derived from DATA_KEY.
const lookupKey = crypto.createHmac('sha256', config.dataKey).update('lookup-key').digest()

export function lookupHash(value) {
  return crypto.createHmac('sha256', lookupKey).update(String(value).trim().toLowerCase()).digest('hex')
}

// ---------- Passwords ----------
// bcrypt is slow on purpose and salts each hash, so stolen hashes are hard
// to crack. The plain password is never stored or logged.

export function hashPassword(password) {
  return bcrypt.hash(password, 12)
}

export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash)
}

// Used when the username doesn't exist, so a wrong username takes as long
// as a wrong password and can't be told apart by timing.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12)
export function burnPasswordCheck(password) {
  return bcrypt.compare(password, DUMMY_HASH)
}

// ---------- Random values ----------

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function randomDigits(count) {
  let out = ''
  for (let i = 0; i < count; i++) {
    out += crypto.randomInt(0, 10)
  }
  return out
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex')
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnpqrstuvwxyz'
const DIGITS = '23456789'

// Temporary password for a new account: 10 characters, always has an
// uppercase letter, a lowercase letter and a number (section 6).
export function generateTemporaryPassword() {
  const all = UPPER + LOWER + DIGITS
  const pick = (set) => set[crypto.randomInt(0, set.length)]
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS)]
  while (chars.length < 10) {
    chars.push(pick(all))
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}
