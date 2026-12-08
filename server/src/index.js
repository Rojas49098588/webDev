import { createApp } from './app.js'
import { config } from './config.js'
import { pool } from './db.js'

await pool.query('SELECT 1').catch((error) => {
  console.error(`Can't reach MySQL (${error.code}). Check the DB_ settings in server/.env.`)
  process.exit(1)
})

createApp().listen(config.port, () => {
  console.log(`Smart Children API listening on http://localhost:${config.port}`)
})
