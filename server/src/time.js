// Dates and times in the facility's time zone (FACILITY_TIME_ZONE in .env),
// so "today" and attendance times match the clock on the center's wall even
// if the server runs somewhere else.
import { config } from './config.js'

function parts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  return Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]))
}

// "YYYY-MM-DD"
export function todayInFacility(date = new Date()) {
  const p = parts(date)
  return `${p.year}-${p.month}-${p.day}`
}

// "YYYY-MM-DD HH:MM:SS", for DATETIME columns
export function nowInFacility(date = new Date()) {
  const p = parts(date)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}
