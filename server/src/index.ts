import 'dotenv/config'
import { createApp } from './app.js'
import type { AuthContext } from './auth.js'
import { findOrphanUserDirs, startJobs } from './jobs.js'
import { legacyDataFile, resolveDataDir } from './paths.js'
import { migrate, MigrationError } from './migrate.js'

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001
// Listen on every interface by default (needed inside Docker). On a bare host
// behind nginx, HOST=127.0.0.1 keeps the plain-HTTP port off the network.
const HOST = process.env.HOST ?? '0.0.0.0'

const dataDir = resolveDataDir()

// First start: create the admin and move the single-user data into their
// folder. Afterwards a no-op; AERARIUM_PASSWORD is only needed for that first start.
try {
  await migrate({
    dataDir,
    legacyFile: legacyDataFile(dataDir),
    adminUsername: process.env.AERARIUM_ADMIN_USERNAME,
    adminPassword: process.env.AERARIUM_PASSWORD,
  })
} catch (e) {
  console.error(`ERROR: ${e instanceof MigrationError ? e.message : (e as Error).stack}`)
  console.error('Refusing to start.')
  process.exit(1)
}

const app = createApp({ dataDir })
const auth = app.locals.auth as AuthContext

if (process.env.AERARIUM_PASSWORD) {
  console.log('Note: AERARIUM_PASSWORD is only used to create the first admin, which is done. You can remove it.')
}
for (const dir of findOrphanUserDirs(auth)) {
  console.warn(`Warning: ${dir} belongs to no user (a delete was interrupted?). It was left as is.`)
}

startJobs(auth)
app.listen(PORT, HOST, () => {
  console.log(`Aerarium running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`)
  console.log(`Data folder: ${dataDir} (${auth.registry.list().length} user(s))`)
})
