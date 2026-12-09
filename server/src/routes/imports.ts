import { Router } from 'express'
import { userStore } from '../auth.js'
import { v4 as uuid } from 'uuid'
import { importCommitInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'
import { accountsExist } from '../accounts.js'
import type { Transaction } from '../../../src/types/index.js'

const router = Router()

router.get('/rules', (req, res) => {
  res.json(userStore(req).read().importRules)
})

router.delete('/rules/:id', (req, res) => {
  const data = userStore(req).read()
  const before = data.importRules.length
  data.importRules = data.importRules.filter(r => r.id !== req.params.id)
  if (data.importRules.length === before) return res.status(404).json({ error: 'Not found' })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

/**
 * Commit a reviewed CSV import in one write: append the transactions and upsert
 * the label rules learned from it. Rows whose importRef is already stored are
 * dropped, so submitting the same file twice cannot double-count.
 */
router.post('/commit', (req, res) => {
  const body = parse(importCommitInput, req.body, res)
  if (!body) return

  const data = userStore(req).read()
  if (!accountsExist(data, body.transactions.map(t => t.accountId), res)) return
  // A row turned into a transfer keeps its bank reference there
  const knownRefs = new Set([...data.transactions, ...data.transfers].map(t => t.importRef).filter(Boolean))
  const created: Transaction[] = []
  for (const tx of body.transactions) {
    if (knownRefs.has(tx.importRef)) continue
    knownRefs.add(tx.importRef)
    created.push({ ...tx, id: uuid() })
  }
  data.transactions.push(...created)

  for (const rule of body.rules) {
    const existing = data.importRules.find(r => r.key === rule.key)
    if (existing) Object.assign(existing, rule)
    else data.importRules.push({ ...rule, id: uuid() })
  }

  userStore(req).write(data)
  res.status(201).json({ created: created.length, skipped: body.transactions.length - created.length })
})

export default router
