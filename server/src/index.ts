import 'dotenv/config'
import { createApp } from './app.js'
import { startSweeper } from './routes/auth.js'
import { DATA_FILE } from './paths.js'

if (!process.env.AERARIUM_PASSWORD) {
  console.error('ERROR: AERARIUM_PASSWORD environment variable is not set. Refusing to start.')
  process.exit(1)
}

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001
// Listen on every interface by default (needed inside Docker). On a bare host
// behind nginx, HOST=127.0.0.1 keeps the plain-HTTP port off the network.
const HOST = process.env.HOST ?? '0.0.0.0'

startSweeper()
createApp().listen(PORT, HOST, () => {
  console.log(`Aerarium running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`)
  console.log(`Data file: ${DATA_FILE}`)
})
