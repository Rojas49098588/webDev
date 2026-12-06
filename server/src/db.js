// MySQL connection pool. Every query in this server goes through q() or a
// transaction, always with ? placeholders and the values passed separately,
// so user input is never pasted into SQL text (SQL injection protection).
import mysql from 'mysql2/promise'
import { config } from './config.js'

export const pool = mysql.createPool({
  ...config.db,
  connectionLimit: 10,
  dateStrings: true, // DATE and DATETIME come back exactly as stored
  decimalNumbers: false, // DECIMAL comes back as a string; see toCents()
})

export async function q(sql, params = [], conn = pool) {
  const [rows] = await conn.execute(sql, params)
  return rows
}

// Runs fn(conn) in a transaction. Rolls back if fn throws.
export async function tx(fn) {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const result = await fn(conn)
    await conn.commit()
    return result
  } catch (error) {
    await conn.rollback()
    throw error
  } finally {
    conn.release()
  }
}

// Money is handled in whole cents so 0.1 + 0.2 problems can't happen.
export function toCents(value) {
  return Math.round(Number(value) * 100)
}

export function fromCents(cents) {
  return (cents / 100).toFixed(2)
}
