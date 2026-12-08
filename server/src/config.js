// Reads settings from server/.env. Copy .env.example to .env and fill it in.
import 'dotenv/config'

function required(name) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing ${name} in server/.env (see .env.example).`)
  }
  return value
}

const dataKeyHex = required('DATA_KEY')
if (!/^[0-9a-f]{64}$/i.test(dataKeyHex)) {
  throw new Error('DATA_KEY must be 64 hex characters (32 bytes). Run "npm run make-key" to create one.')
}

export const config = {
  port: Number(process.env.PORT || 3001),
  production: process.env.NODE_ENV === 'production',
  resendApiKey: required('RESEND_API_KEY'),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'smart_children',
    // The connection to MySQL is always encrypted. A hosted database
    // (DB_SSL=true) must present a trusted certificate. A local MySQL uses
    // its own self-signed certificate, which can't be verified but still
    // encrypts the traffic.
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : { rejectUnauthorized: false },
  },
  // 32-byte key for AES-256-GCM. Losing it makes the encrypted columns unreadable.
  dataKey: Buffer.from(dataKeyHex, 'hex'),
  // The facility's time zone; attendance times and "today" use it.
  timeZone: process.env.FACILITY_TIME_ZONE || 'America/Chicago',
  sessionIdleMinutes: Number(process.env.SESSION_IDLE_MINUTES || 30),
  sessionMaxHours: Number(process.env.SESSION_MAX_HOURS || 8),
}
