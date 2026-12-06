// Builds the Express app: security headers, routes, and role checks.
import express from 'express'
import cookieParser from 'cookie-parser'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { config } from './config.js'
import { requireSession, requireRole, requireCsrf, errorHandler } from './middleware.js'
import authRoutes from './routes/auth.js'
import adminRoutes from './routes/admin.js'
import staffRoutes from './routes/staff.js'
import caretakerRoutes from './routes/caretaker.js'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  if (config.production) {
    app.set('trust proxy', 1) // hosting providers put HTTPS in front of the app
  }

  // Security headers: no framing (clickjacking), no MIME sniffing, a strict
  // Content Security Policy (limits damage from any XSS), and HTTPS-only
  // when deployed.
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
        "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    })
    if (config.production) {
      res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    }
    if (req.path.startsWith('/api/')) {
      res.set('Cache-Control', 'no-store') // personal data shouldn't sit in caches
    }
    next()
  })

  // Deployed behind HTTPS: send plain-HTTP visitors to HTTPS.
  if (config.production) {
    app.use((req, res, next) => (req.secure ? next() : res.redirect(301, `https://${req.headers.host}${req.originalUrl}`)))
  }

  app.use(express.json({ limit: '50kb' }))
  app.use(cookieParser())

  app.get('/api/health', (req, res) => res.json({ ok: true }))

  app.use('/api/auth', authRoutes)

  // RBAC: each group of routes is limited to one role, and every change
  // needs the CSRF token.
  app.use('/api/admin', requireSession(), requireCsrf, requireRole('admin'), adminRoutes)
  app.use('/api/staff', requireSession(), requireCsrf, requireRole('staff'), staffRoutes)
  app.use('/api/caretaker', requireSession(), requireCsrf, requireRole('caretaker'), caretakerRoutes)

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }))

  // When deployed, the same server also serves the built website (npm run build).
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist')
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false }))
    app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')))
  }

  app.use(errorHandler)
  return app
}
