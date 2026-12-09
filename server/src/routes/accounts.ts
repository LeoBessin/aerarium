import { Router } from 'express'
import { v4 as uuid } from 'uuid'
import { userStore } from '../auth.js'
import { accountInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).read().accounts)
})

router.post('/', (req, res) => {
  const input = parse(accountInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  const account = { ...input, id: uuid() }
  data.accounts.push(account)
  userStore(req).write(data)
  res.status(201).json(account)
})

router.put('/:id', (req, res) => {
  const data = userStore(req).read()
  const idx = data.accounts.findIndex(a => a.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  const { id: _ignored, ...current } = data.accounts[idx]
  const input = parse(accountInput, { ...current, ...req.body }, res)
  if (!input) return
  data.accounts[idx] = { ...input, id: req.params.id }
  userStore(req).write(data)
  res.json(data.accounts[idx])
})

/**
 * Only an unused account can be deleted. Deleting one with history would
 * either orphan its transactions or erase transfers; archiving keeps both.
 */
router.delete('/:id', (req, res) => {
  const data = userStore(req).read()
  const id = req.params.id
  if (!data.accounts.some(a => a.id === id)) return res.status(404).json({ error: 'Not found' })
  const used =
    data.transactions.filter(t => t.accountId === id).length +
    data.transfers.filter(t => t.fromAccountId === id || t.toAccountId === id).length
  if (used) {
    return res.status(409).json({
      error: `This account has ${used} transaction${used === 1 ? '' : 's'} or transfers. Archive it instead, or move them to another account first.`,
    })
  }
  data.accounts = data.accounts.filter(a => a.id !== id)
  // A rule can point to it without having created anything yet
  data.recurring = data.recurring.map(r => {
    if (r.accountId !== id) return r
    const { accountId: _a, ...rest } = r
    return rest
  })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

export default router
