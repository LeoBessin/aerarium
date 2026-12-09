import { Router } from 'express'
import { userStore } from '../auth.js'
import { v4 as uuid } from 'uuid'
import { periodInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).read().periods)
})

router.post('/', (req, res) => {
  const input = parse(periodInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  const period = { ...input, id: uuid() }
  data.periods.push(period)
  userStore(req).write(data)
  res.status(201).json(period)
})

router.put('/:id', (req, res) => {
  const data = userStore(req).read()
  const idx = data.periods.findIndex(p => p.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  // Validate the merged record: moving only the start past the end must fail too
  const { id: _ignored, ...current } = data.periods[idx]
  const input = parse(periodInput, { ...current, ...req.body }, res)
  if (!input) return
  data.periods[idx] = { ...input, id: req.params.id }
  userStore(req).write(data)
  res.json(data.periods[idx])
})

router.delete('/:id', (req, res) => {
  const data = userStore(req).read()
  const before = data.periods.length
  data.periods = data.periods.filter(p => p.id !== req.params.id)
  if (data.periods.length === before) return res.status(404).json({ error: 'Not found' })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

export default router
