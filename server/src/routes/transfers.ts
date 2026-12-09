import { Router } from 'express'
import { v4 as uuid } from 'uuid'
import { readData, writeData } from '../store.js'
import { transferCreateInput, transferInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'
import { accountsExist } from '../accounts.js'

const router = Router()

router.get('/', (_req, res) => {
  res.json(readData().transfers)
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
  const data = readData()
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
  writeData(data)
  res.status(201).json(transfer)
})

router.put('/:id', (req, res) => {
  const data = readData()
  const idx = data.transfers.findIndex(t => t.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  const { id: _ignored, ...current } = data.transfers[idx]
  const input = parse(transferInput, { ...current, ...req.body }, res)
  if (!input) return
  if (!accountsExist(data, [input.fromAccountId, input.toAccountId], res)) return
  data.transfers[idx] = { ...input, id: req.params.id }
  writeData(data)
  res.json(data.transfers[idx])
})

router.delete('/:id', (req, res) => {
  const data = readData()
  const before = data.transfers.length
  data.transfers = data.transfers.filter(t => t.id !== req.params.id)
  if (data.transfers.length === before) return res.status(404).json({ error: 'Not found' })
  writeData(data)
  res.json({ deleted: 1 })
})

export default router
