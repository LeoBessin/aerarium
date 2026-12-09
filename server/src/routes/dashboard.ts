import { Router } from 'express'
import { userStore } from '../auth.js'
import { dashboardInput } from '../../../src/lib/schemas.js'
import { parse } from '../validate.js'

const router = Router()

router.get('/', (req, res) => {
  res.json(userStore(req).read().dashboard)
})

router.put('/', (req, res) => {
  const cards = parse(dashboardInput, req.body, res)
  if (!cards) return
  const data = userStore(req).read()
  data.dashboard = cards
  userStore(req).write(data)
  res.json(data.dashboard)
})

export default router
