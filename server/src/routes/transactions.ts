import { Router } from 'express'
import { userStore } from '../auth.js'
import { v4 as uuid } from 'uuid'
import { bulkAccountInput, bulkDeleteInput, transactionInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'
import { catchUpRecurring } from '../recurring.js'
import { accountsExist } from '../accounts.js'

const router = Router()

router.get('/', (req, res) => {
  const data = userStore(req).read()
  // Recurring transactions appear once their date has come. Checked here, where
  // every page that shows transactions loads them; nothing is written unless
  // something was due.
  if (catchUpRecurring(data).length) userStore(req).write(data)
  res.json(data.transactions)
})

router.post('/', (req, res) => {
  const input = parse(transactionInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  if (!accountsExist(data, [input.accountId], res)) return
  const tx = { ...input, id: uuid() }
  data.transactions.push(tx)
  userStore(req).write(data)
  res.status(201).json(tx)
})

router.put('/:id', (req, res) => {
  const data = userStore(req).read()
  const idx = data.transactions.findIndex(t => t.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  // Validate the record as it will be stored, so a partial update can't leave it invalid
  const { id: _ignored, ...current } = data.transactions[idx]
  const input = parse(transactionInput, { ...current, ...req.body }, res)
  if (!input) return
  if (!accountsExist(data, [input.accountId], res)) return
  data.transactions[idx] = { ...input, id: req.params.id }
  userStore(req).write(data)
  res.json(data.transactions[idx])
})

/** Move several transactions to an account (or to none, with accountId ''). */
router.patch('/account', (req, res) => {
  const input = parse(bulkAccountInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  if (!accountsExist(data, [input.accountId], res)) return
  const ids = new Set(input.ids)
  let updated = 0
  data.transactions = data.transactions.map(t => {
    if (!ids.has(t.id)) return t
    updated++
    const { accountId: _a, ...rest } = t
    return input.accountId ? { ...rest, accountId: input.accountId } : rest
  })
  userStore(req).write(data)
  res.json({ updated })
})

router.delete('/', (req, res) => {
  const input = parse(bulkDeleteInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  const ids = new Set(input.ids)
  const before = data.transactions.length
  data.transactions = data.transactions.filter(t => !ids.has(t.id))
  userStore(req).write(data)
  res.json({ deleted: before - data.transactions.length })
})

router.delete('/:id', (req, res) => {
  const data = userStore(req).read()
  const before = data.transactions.length
  data.transactions = data.transactions.filter(t => t.id !== req.params.id)
  if (data.transactions.length === before) return res.status(404).json({ error: 'Not found' })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

export default router
