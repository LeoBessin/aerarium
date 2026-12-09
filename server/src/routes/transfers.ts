import { Router } from 'express'
import { v4 as uuid } from 'uuid'
import { userStore } from '../auth.js'
import { transferCreateInput, transferInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'
import { accountsExist } from '../accounts.js'

const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).read().transfers)
})

/**
 * Create a transfer. With replaceTransactionId, the transaction it replaces
 * (an expense or income that was really money moved between your accounts)
 * is deleted in the same write, keeping its bank reference so a re-import
 * doesn't bring it back.
 */
router.post('/', (req, res) => {
  const input = parse(transferCreateInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  if (!accountsExist(data, [input.fromAccountId, input.toAccountId], res)) return
  const { replaceTransactionId, ...fields } = input
  let importRef = fields.importRef
  if (replaceTransactionId) {
    const replaced = data.transactions.find(t => t.id === replaceTransactionId)
    if (!replaced) return res.status(404).json({ error: 'The transaction to replace no longer exists' })
    importRef ??= replaced.importRef
    data.transactions = data.transactions.filter(t => t.id !== replaceTransactionId)
  }
  const transfer = { ...fields, ...(importRef ? { importRef } : {}), id: uuid() }
  data.transfers.push(transfer)
  userStore(req).write(data)
  res.status(201).json(transfer)
})

router.put('/:id', (req, res) => {
  const data = userStore(req).read()
  const idx = data.transfers.findIndex(t => t.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  const { id: _ignored, ...current } = data.transfers[idx]
  const input = parse(transferInput, { ...current, ...req.body }, res)
  if (!input) return
  if (!accountsExist(data, [input.fromAccountId, input.toAccountId], res)) return
  data.transfers[idx] = { ...input, id: req.params.id }
  userStore(req).write(data)
  res.json(data.transfers[idx])
})

router.delete('/:id', (req, res) => {
  const data = userStore(req).read()
  const before = data.transfers.length
  data.transfers = data.transfers.filter(t => t.id !== req.params.id)
  if (data.transfers.length === before) return res.status(404).json({ error: 'Not found' })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

export default router
