import { describe, expect, it } from 'vitest'
import type { Period, Transaction } from '@/types'
import { periodReport, periodTotals } from './periodReport'

const NOW = new Date(2026, 11, 9, 15, 0)

let n = 0
const tx = (date: string, amount: number, type: 'income' | 'expense', categories: string[] = []): Transaction =>
  ({ id: `t${++n}`, label: `x${n}`, amount, type, date, categories })
const period = (id: string, label: string, startDate: string, endDate: string): Period =>
  ({ id, label, color: '#5e6ad2', startDate, endDate })

const lisbon = period('a', 'Trip', '2026-10-10', '2026-10-13') // 4 days
const rome = period('b', 'Trip', '2026-12-05', '2026-12-14') // 10 days, 5 elapsed
const work = period('w', 'Work', '2026-12-01', '2026-12-31')
const periods = [rome, work, lisbon]

const data: Transaction[] = [
  tx('2026-10-10', 120, 'expense', ['Lodging']),
  tx('2026-10-11', 40, 'expense', ['Food', 'Restaurant']),
  tx('2026-10-12', 40, 'expense', ['Food']),
  tx('2026-10-14', 999, 'expense', ['Food']), // the day after: not in the trip
  tx('2026-12-05', 300, 'expense', ['Lodging']),
  tx('2026-12-06', 50, 'expense', ['Food']),
  tx('2026-12-07', 20, 'expense', []),
  tx('2026-12-08', 100, 'income', ['Refund']),
]

describe('periodTotals', () => {
  it('measures a period under way over the days that have passed', () => {
    const t = periodTotals(data, rome, NOW)
    expect(t).toMatchObject({ days: 10, elapsedDays: 5, income: 100, expense: 370, perDay: 74 })
    expect(t.categories).toEqual([
      { category: 'Lodging', amount: 300 },
      { category: 'Food', amount: 50 },
      { category: 'Uncategorised', amount: 20 },
    ])
  })

  it('has no daily rate before a period starts', () => {
    const later = period('c', 'Trip', '2027-01-01', '2027-01-03')
    expect(periodTotals(data, later, NOW)).toMatchObject({ elapsedDays: 0, perDay: 0, expense: 0 })
  })
})

describe('periodReport', () => {
  it('compares each category per day with the previous period of the same name', () => {
    const r = periodReport(data, periods, [], rome, NOW)
    expect(r.previous?.period.id).toBe('a')
    expect(r.previous).toMatchObject({ expense: 200, perDay: 50 })
    expect(r.categories).toEqual([
      { category: 'Lodging', amount: 300, perDay: 60, previousPerDay: 30 },
      { category: 'Food', amount: 50, perDay: 10, previousPerDay: 20 },
      { category: 'Uncategorised', amount: 20, perDay: 4, previousPerDay: 0 },
    ])
    expect(r.siblings.map(p => p.id)).toEqual(['a', 'b'])
    expect(r.largest.map(t => t.amount)).toEqual([300, 50, 20])
  })

  it('has nothing to compare for the first period of a name, and lists dropped categories', () => {
    expect(periodReport(data, periods, [], lisbon, NOW).previous).toBeNull()
    const quiet = period('q', 'Trip', '2026-12-20', '2026-12-21')
    const r = periodReport(data, [...periods, quiet], [], quiet, new Date(2026, 11, 22))
    expect(r.categories.map(c => [c.category, c.amount])).toEqual([['Lodging', 0], ['Food', 0], ['Uncategorised', 0]])
  })

  it('shows the budgets set for its name, with overspending carried from the last one', () => {
    const budgets = [
      { id: 'f', category: 'Lodging', amount: 200, periodLabel: 'Trip', carryFrom: '2026-01-01' },
      { id: 'm', category: 'Food', amount: 500 },
    ]
    const r = periodReport(data, periods, budgets, rome, NOW)
    expect(r.budgets).toHaveLength(1)
    expect(r.budgets[0]).toMatchObject({ carried: 0, spent: 300, available: 200 })
    const later = period('c', 'Trip', '2027-01-01', '2027-01-03')
    const next = periodReport(data, [...periods, later], budgets, later, NOW)
    expect(next.budgets[0]).toMatchObject({ carried: 100, available: 100 })
  })
})
