// TEST_EMAIL in server/.env: when set, every email address that db:reset and
// db:import write (the admin, every account, every authorized caretaker and
// every account request) is this one address, so a single tester receives all
// of the app's email. Left empty, each keeps its own @example.com address,
// which reaches no one.
import '../src/config.js'
import { validateEmail } from '../src/validation.js'

const testEmail = (process.env.TEST_EMAIL ?? '').trim()
if (testEmail && validateEmail(testEmail)) {
  console.error(`TEST_EMAIL in server/.env must be one email address, or empty. ${validateEmail(testEmail)}`)
  process.exit(1)
}

export { testEmail }

// The address to store: TEST_EMAIL if set, otherwise the one given.
export const emailFor = (address) => testEmail || address
