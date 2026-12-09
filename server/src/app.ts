import express from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import path from 'path'
import transactionsRouter from './routes/transactions.js'
import periodsRouter from './routes/periods.js'
import budgetsRouter from './routes/budgets.js'
import dashboardRouter from './routes/dashboard.js'
import settingsRouter from './routes/settings.js'
import importsRouter from './routes/imports.js'
import backupsRouter from './routes/backups.js'
import recurringRouter from './routes/recurring.js'
import accountsRouter from './routes/accounts.js'
import transfersRouter from './routes/transfers.js'
import authRouter, { isValidSession, COOKIE_NAME } from './routes/auth.js'
import { errorHandler } from './validate.js'
import { STATIC_DIR } from './paths.js'

/** The Express app, without listening: index.ts starts it, tests drive it directly. */
export function createApp() {
  const app = express()

  // Which proxies may set X-Forwarded-For / -Proto. The default trusts loopback
  // and private networks: nginx on the same host, or in front of a Docker
  // bridge. A client connecting straight from the internet can't spoof its IP
  // (used for login rate limiting) or claim HTTPS this way.
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal')
  app.disable('x-powered-by')

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    next()
  })

  // Only needed when the frontend is served from another origin. The Vite dev
  // server proxies /api, so dev and production are both same-origin: off by default.
  if (process.env.CORS_ORIGIN) app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }))

  // Full-data restores and CSV imports exceed the 100kb default, but only those two
  // routes get the big limit, and only once the session is checked (below).
  const LARGE_BODY_PATHS = ['/api/settings/import', '/api/imports/commit']
  const smallJson = express.json()
  const largeJson = express.json({ limit: '10mb' })
  app.use((req, res, next) => (LARGE_BODY_PATHS.includes(req.path) ? next() : smallJson(req, res, next)))
  app.use(cookieParser())

  // Health check (public)
  app.get('/health', (_req, res) => res.json({ ok: true }))

  // Auth routes (public)
  app.use('/api/auth', authRouter)

  // Auth middleware for all other API routes
  app.use('/api', (req, res, next) => {
    const token = req.cookies?.[COOKIE_NAME]
    if (!isValidSession(token)) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    next()
  })

  app.use(LARGE_BODY_PATHS, largeJson)

  app.use('/api/transactions', transactionsRouter)
  app.use('/api/periods', periodsRouter)
  app.use('/api/budgets', budgetsRouter)
  app.use('/api/dashboard', dashboardRouter)
  app.use('/api/settings', settingsRouter)
  app.use('/api/imports', importsRouter)
  app.use('/api/backups', backupsRouter)
  app.use('/api/recurring', recurringRouter)
  app.use('/api/accounts', accountsRouter)
  app.use('/api/transfers', transfersRouter)
  // An unknown API path is an error, not the app's HTML page
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }))

  // Serve the built frontend
  app.use(express.static(STATIC_DIR, {
    setHeaders(res, file) {
      // Built files have a content hash in their name: a new build means a new name
      if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      // The service worker must be re-checked on every load to pick up a new version
      else if (file.endsWith(`${path.sep}sw.js`)) res.setHeader('Cache-Control', 'no-cache')
    },
  }))
  app.get('*', (_req, res) => {
    res.sendFile(path.join(STATIC_DIR, 'index.html'))
  })

  app.use(errorHandler)
  return app
}
