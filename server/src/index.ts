import 'dotenv/config'
import { createApp } from './app.js'
import type { AuthContext } from './auth.js'
import { startJobs } from './jobs.js'
import { resolveDataDir } from './paths.js'

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001
// Listen on every interface by default (needed inside Docker). On a bare host
// behind nginx, HOST=127.0.0.1 keeps the plain-HTTP port off the network.
const HOST = process.env.HOST ?? '0.0.0.0'

const dataDir = resolveDataDir()
const app = createApp({ dataDir })
const auth = app.locals.auth as AuthContext

startJobs(auth)
app.listen(PORT, HOST, () => {
  console.log(`Aerarium running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`)
  console.log(`Data folder: ${dataDir} (${auth.registry.list().length} user(s))`)
})
