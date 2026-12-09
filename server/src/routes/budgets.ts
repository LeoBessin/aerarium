import { Router } from 'express'
import { userStore } from '../auth.js'
import { v4 as uuid } from 'uuid'
import { budgetInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'
import type { Budget } from '../../../src/types/index.js'

const router = Router()

/** One budget per category and scope (monthly, or one period name): the
 *  Budget vs Actual card shows one bar for each. */
const sameScope = (a: Omit<Budget, 'id'>, b: Omit<Budget, 'id'>) =>
  a.category === b.category && (a.periodLabel ?? '') === (b.periodLabel ?? '')

const conflict = (b: Omit<Budget, 'id'>) =>
  `There is already a ${b.periodLabel ? `“${b.periodLabel}”` : 'monthly'} budget for ${b.category}`

router.get('/', (req, res) => {
  res.json(userStore(req).read().budgets)
})

router.post('/', (req, res) => {
  const input = parse(budgetInput, req.body, res)
  if (!input) return
  const data = userStore(req).read()
  if (data.budgets.some(b => sameScope(b, input))) return res.status(409).json({ error: conflict(input) })
  const budget = { ...input, id: uuid() }
  data.budgets.push(budget)
  userStore(req).write(data)
  res.status(201).json(budget)
})

router.put('/:id', (req, res) => {
  const data = userStore(req).read()
  const idx = data.budgets.findIndex(b => b.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  const { id: _ignored, ...current } = data.budgets[idx]
  const input = parse(budgetInput, { ...current, ...req.body }, res)
  if (!input) return
  if (data.budgets.some(b => b.id !== req.params.id && sameScope(b, input))) {
    return res.status(409).json({ error: conflict(input) })
  }
  data.budgets[idx] = { ...input, id: req.params.id }
  userStore(req).write(data)
  res.json(data.budgets[idx])
})

router.delete('/:id', (req, res) => {
  const data = userStore(req).read()
  const before = data.budgets.length
  data.budgets = data.budgets.filter(b => b.id !== req.params.id)
  if (data.budgets.length === before) return res.status(404).json({ error: 'Not found' })
  userStore(req).write(data)
  res.json({ deleted: 1 })
})

export default router
