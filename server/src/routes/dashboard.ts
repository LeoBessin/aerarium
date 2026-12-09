import { Router } from 'express'
import { readData, writeData } from '../store.js'
import { dashboardInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (_req, res) => {
  res.json(readData().dashboard)
})

router.put('/', (req, res) => {
  const cards = parse(dashboardInput, req.body, res)
  if (!cards) return
  const data = readData()
  data.dashboard = cards
  writeData(data)
  res.json(data.dashboard)
})

export default router
