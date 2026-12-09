import { Router } from 'express'
import { userStore } from '../auth.js'
import { aerariumData, describeIssues } from '../../../src/lib/schemas.js'

/**
 * Automatic backups (see store.ts). None of these routes read the current data
 * file, so they still work when it's damaged: that's when they're needed most.
 */
const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).listBackups())
})

router.get('/:name', (req, res) => {
  const raw = userStore(req).readBackup(req.params.name)
  if (raw === null) return res.status(404).json({ error: 'No such backup' })
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}"`)
  res.send(raw)
})

router.post('/:name/restore', (req, res) => {
  const raw = userStore(req).readBackup(req.params.name)
  if (raw === null) return res.status(404).json({ error: 'No such backup' })
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return res.status(422).json({ error: 'This backup is not valid JSON and cannot be restored.' })
  }
  const result = aerariumData.safeParse(json)
  if (!result.success) {
    return res.status(422).json({ error: `This backup can't be restored: ${describeIssues(result.error)}` })
  }
  const { backup } = userStore(req).replace(result.data)
  res.json({ ok: true, backup })
})

export default router
