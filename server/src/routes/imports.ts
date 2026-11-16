import { Router } from 'express'
import { readData, writeData } from '../store.js'
import { v4 as uuid } from 'uuid'
import type { ImportRule, Transaction } from '../../../src/types/index.js'

const router = Router()

router.get('/rules', (_req, res) => {
  res.json(readData().importRules)
})

router.delete('/rules/:id', (req, res) => {
  const data = readData()
  const before = data.importRules.length
  data.importRules = data.importRules.filter(r => r.id !== req.params.id)
  if (data.importRules.length === before) return res.status(404).json({ error: 'Not found' })
  writeData(data)
  res.json({ deleted: 1 })
})

/**
 * Commit a reviewed CSV import in one write: append the transactions and upsert
 * the label rules learned from it. Rows whose importRef is already stored are
 * dropped, so submitting the same file twice cannot double-count.
 */
router.post('/commit', (req, res) => {
  const body = req.body as {
    transactions?: Omit<Transaction, 'id'>[]
    rules?: Omit<ImportRule, 'id'>[]
  }
  if (!Array.isArray(body.transactions) || !Array.isArray(body.rules)) {
    res.status(400).json({ error: 'Expected { transactions: [], rules: [] }' })
    return
  }

  const data = readData()
  const knownRefs = new Set(data.transactions.map(t => t.importRef).filter(Boolean))
  const created: Transaction[] = []
  for (const tx of body.transactions) {
    if (tx.importRef && knownRefs.has(tx.importRef)) continue
    if (tx.importRef) knownRefs.add(tx.importRef)
    created.push({
      label: String(tx.label),
      amount: Number(tx.amount),
      type: tx.type === 'income' ? 'income' : 'expense',
      date: String(tx.date),
      categories: Array.isArray(tx.categories) ? tx.categories.map(String) : [],
      ...(tx.importRef ? { importRef: String(tx.importRef) } : {}),
      id: uuid(),
    })
  }
  data.transactions.push(...created)

  for (const rule of body.rules) {
    const next = {
      key: String(rule.key),
      label: String(rule.label),
      categories: Array.isArray(rule.categories) ? rule.categories.map(String) : [],
    }
    const existing = data.importRules.find(r => r.key === next.key)
    if (existing) Object.assign(existing, next)
    else data.importRules.push({ ...next, id: uuid() })
  }

  writeData(data)
  res.status(201).json({ created: created.length, skipped: body.transactions.length - created.length })
})

export default router
