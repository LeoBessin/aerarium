import { Router } from 'express'
import { readData, writeData, replaceData } from '../store.js'
import { aerariumData, settingsInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (_req, res) => {
  res.json(readData().settings)
})

router.put('/', (req, res) => {
  const data = readData()
  // Only known settings are kept, each checked: an unknown currency code used to
  // be stored as-is and then crashed every amount on screen
  const settings = parse(settingsInput, { ...data.settings, ...req.body }, res)
  if (!settings) return
  data.settings = settings
  writeData(data)
  res.json(data.settings)
})

// Export full data
router.get('/export', (_req, res) => {
  const data = readData()
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Content-Disposition', 'attachment; filename="aerarium.json"')
  res.json(data)
})

/**
 * Restore a full export. The file is checked record by record first, and the
 * current data is copied to backups/ before being replaced, so a bad or wrong
 * file can always be undone from Settings → Backups.
 */
router.post('/import', (req, res) => {
  const data = parse(aerariumData, req.body, res)
  if (!data) return
  const { backup } = replaceData(data)
  res.json({ ok: true, backup })
})

export default router
