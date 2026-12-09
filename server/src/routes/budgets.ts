import { Router } from 'express'
import { readData, writeData } from '../store.js'
import { v4 as uuid } from 'uuid'
import { budgetInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (_req, res) => {
  res.json(readData().budgets)
})

router.post('/', (req, res) => {
  const input = parse(budgetInput, req.body, res)
  if (!input) return
  const data = readData()
  // One budget per category: the Budget vs Actual card shows one bar each
  if (data.budgets.some(b => b.category === input.category)) {
    return res.status(409).json({ error: `There is already a budget for ${input.category}` })
  }
  const budget = { ...input, id: uuid() }
  data.budgets.push(budget)
  writeData(data)
  res.status(201).json(budget)
})

router.put('/:id', (req, res) => {
  const data = readData()
  const idx = data.budgets.findIndex(b => b.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'Not found' })
  const { id: _ignored, ...current } = data.budgets[idx]
  const input = parse(budgetInput, { ...current, ...req.body }, res)
  if (!input) return
  if (data.budgets.some(b => b.id !== req.params.id && b.category === input.category)) {
    return res.status(409).json({ error: `There is already a budget for ${input.category}` })
  }
  data.budgets[idx] = { ...input, id: req.params.id }
  writeData(data)
  res.json(data.budgets[idx])
})

router.delete('/:id', (req, res) => {
  const data = readData()
  const before = data.budgets.length
  data.budgets = data.budgets.filter(b => b.id !== req.params.id)
  if (data.budgets.length === before) return res.status(404).json({ error: 'Not found' })
  writeData(data)
  res.json({ deleted: 1 })
})

export default router
