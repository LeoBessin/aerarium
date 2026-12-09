import { Router } from 'express'
import { v4 as uuid } from 'uuid'
import { userStore } from '../auth.js'
import { recurringInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'
import { catchUpRecurring } from '../recurring.js'
import { accountsExist } from '../accounts.js'

const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).read().recurring)
})

/** Create a rule; occurrences already due (start date today or earlier) are created at once. */
router.post('/', (req, res) => {
  const input = parse(recurringInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  if (!accountsExist(data, [input.accountId], res)) return
  const rule = { ...input, id: uuid() }
  data.recurring.push(rule)
  const created = catchUpRecurring(data)
  userStore(req).write(data)
  res.status(201).json({ rule, created: created.length })
})

/**
 * Edit a rule. Only future occurrences change: transactions it already created
 * stay as they are, and lastCreated keeps it from re-creating past dates.
 */
router.put('/:id', (req, res) => {
  const data = userStore(req).read()
  const idx = data.recurring.findIndex(r => r.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  const { id: _id, lastCreated, ...current } = data.recurring[idx]
  const input = parse(recurringInput, { ...current, ...req.body }, res)
  if (!input) return
  if (!accountsExist(data, [input.accountId], res)) return
  data.recurring[idx] = { ...input, id: req.params.id, ...(lastCreated ? { lastCreated } : {}) }
  const created = catchUpRecurring(data)
  userStore(req).write(data)
  res.json({ rule: data.recurring[idx], created: created.length })
})

/** Delete a rule. The transactions it created are kept, as ordinary ones. */
router.delete('/:id', (req, res) => {
  const data = userStore(req).read()
  const before = data.recurring.length
  data.recurring = data.recurring.filter(r => r.id !== req.params.id)
  if (data.recurring.length === before) return res.status(404).json({ error: 'Not found' })
  data.transactions = data.transactions.map(t => {
    if (t.recurringId !== req.params.id) return t
    const { recurringId: _r, ...rest } = t
    return rest
  })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

export default router
