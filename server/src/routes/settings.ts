import { Router } from 'express'
import { userStore } from '../auth.js'
import { aerariumData, settingsInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).read().settings)
})

router.put('/', (req, res) => {
  const data = userStore(req).read()
  // Only known settings are kept, each checked: an unknown currency code used to
  // be stored as-is and then crashed every amount on screen
  const settings = parse(settingsInput, { ...data.settings, ...req.body }, res)
  if (!settings) return
  data.settings = settings
  userStore(req).write(data)
  res.json(data.settings)
})

// Export full data
router.get('/export', (req, res) => {
  const data = userStore(req).read()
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
  const { backup } = userStore(req).replace(data)
  res.json({ ok: true, backup })
})

export default router
