import { describe, expect, it } from 'vitest'
import type { DashboardCard, Period, Transaction } from '@/types'
import {
  avgDailyPerPeriod, budgetStatus, budgetVsActual, categoryBreakdown, currentBudgetStatus, monthInterval, dailyBreakdown, elapsedSlice, netCard,
  topCategories, topCategoryPerPeriod, totalCard, trendWindows,
} from './metrics'

// "Today" is 9 December 2026, mid-afternoon
const NOW = new Date(2026, 11, 9, 15, 0)
const DEC = new Date(2026, 11, 1)
const NOV = new Date(2026, 10, 1)

let n = 0
const tx = (date: string, amount: number, type: 'income' | 'expense', categories: string[] = [], label = 'x'): Transaction =>
  ({ id: `t${++n}`, label, amount, type, date, categories })
const card = (type: DashboardCard['type'], config: DashboardCard['config'] = {}): DashboardCard =>
  ({ id: 'c', title: '', type, chartType: 'bar', config, layout: { x: 0, y: 0, w: 4, h: 4 } })
const period = (id: string, label: string, startDate: string, endDate: string): Period =>
  ({ id, label, color: '#5e6ad2', startDate, endDate })

// November: groceries every 3 days from the 1st, a restaurant, salary on the 28th.
// December so far: only expenses, salary not in yet.
const data: Transaction[] = [
  ...[1, 4, 7, 10, 13, 16, 19, 22, 25, 28].map(d => tx(`2026-11-${String(d).padStart(2, '0')}`, 40, 'expense', ['Food'], 'Groceries')),
  tx('2026-11-05', 60, 'expense', ['Food', 'Restaurant'], 'Bistro'),
  tx('2026-11-28', 2500, 'income', ['Salary'], 'Salary'),
  ...['01', '03', '05', '08'].map(d => tx(`2026-12-${d}`, 50, 'expense', ['Food'], 'Groceries')),
  tx('2026-12-04', 80, 'expense', ['Food', 'Restaurant'], 'Bistro'),
  tx('2026-12-06', 120, 'expense', ['Transport', 'Travel'], 'Train'),
]

it('runs in a pinned timezone', () => {
  expect(process.env.TZ).toBe('Europe/Paris')
})

describe('trendWindows', () => {
  it('compares the current month so far with the same days of the previous month', () => {
    const w = trendWindows(DEC, NOW)
    expect(w.label).toBe('Nov 1–9')
    expect(w.previous.start).toEqual(new Date(2026, 10, 1))
    expect(w.previous.end.getDate()).toBe(9)
    expect(w.current.end.getDate()).toBe(9)
  })

  it('caps the day at the length of a shorter previous month', () => {
    // 31 March against February, which has 28 days in 2026
    const w = trendWindows(new Date(2026, 2, 1), new Date(2026, 2, 31, 12))
    expect(w.label).toBe('Feb 1–28')
    expect(w.previous.end.getDate()).toBe(28)
  })

  it('compares whole months for a month that is over', () => {
    const w = trendWindows(NOV, NOW)
    expect(w.label).toBe('Oct')
    expect(w.current.end.getDate()).toBe(30)
  })
})

describe('totalCard', () => {
  it('sums the month and compares with the same span of last month', () => {
    const r = totalCard(data, card('total', { direction: 'expense' }), DEC, NOW)
    expect(r.total).toBe(400)
    // 1–9 Nov: groceries on the 1st, 4th and 7th (120) + restaurant (60) = 180
    expect(r.trend?.pct).toBeCloseTo(((400 - 180) / 180) * 100)
    expect(r.trend?.label).toBe('Nov 1–9')
    expect(r.trend?.good).toBe(false) // spending more is bad
  })

  it('calls more income good news', () => {
    const extra = [...data, tx('2026-12-02', 100, 'income'), tx('2026-11-02', 50, 'income')]
    const r = totalCard(extra, card('total', { direction: 'income' }), DEC, NOW)
    expect(r.trend?.good).toBe(true)
  })

  it('shows a legacy "both" card as the net, without a trend', () => {
    const r = totalCard(data, card('total', { direction: 'both' }), NOV, NOW)
    expect(r.total).toBe(2500 - 400 - 60)
    expect(r.trend).toBeNull()
  })

  it('has no trend when the previous span had nothing', () => {
    expect(totalCard(data, card('total', { direction: 'income' }), DEC, NOW).trend).toBeNull()
  })
})

describe('netCard', () => {
  it('gives income, expenses and the change against the same span of last month', () => {
    const r = netCard(data, card('net'), DEC, NOW)
    expect(r).toMatchObject({ income: 0, expense: 400, net: -400 })
    // Net so far (-400) against 1–9 Nov (-180)
    expect(r.delta).toEqual({ amount: -220, label: 'Nov 1–9' })
  })
})

describe('dailyBreakdown', () => {
  it('keeps a month whose running balance never goes above zero', () => {
    const r = dailyBreakdown(data, card('daily-breakdown'), DEC)
    expect(r.count).toBe(6)
    expect(r.series).toHaveLength(31)
    expect(r.series[0].value).toBe(-50)
    expect(r.series[8].value).toBe(-400)
    expect(r.series.every(d => d.value <= 0)).toBe(true)
  })
})

describe('elapsedSlice', () => {
  const dec = period('p', 'December', '2026-12-01', '2026-12-31')

  it('stops at today in the current month', () => {
    expect(elapsedSlice(dec, DEC, NOW)?.days).toBe(9)
  })

  it('is null for a period that has not started', () => {
    expect(elapsedSlice(period('h', 'Holidays', '2026-12-20', '2026-12-31'), DEC, NOW)).toBeNull()
  })

  it('clamps a period crossing months to the viewed month', () => {
    // A pay cycle from 25 Nov to 24 Dec, seen in November: 25–30 Nov
    expect(elapsedSlice(period('c', 'Cycle', '2026-11-25', '2026-12-24'), NOV, NOW)?.days).toBe(6)
  })

  it('counts days correctly across the clock change', () => {
    // Clocks go forward on 29 March 2026 in Paris: 23-hour day
    const march = new Date(2026, 2, 1)
    expect(elapsedSlice(period('d', 'DST', '2026-03-28', '2026-03-30'), march, new Date(2026, 5, 1))?.days).toBe(3)
  })
})

describe('avgDailyPerPeriod', () => {
  const periods = [
    period('dec', 'December', '2026-12-01', '2026-12-31'),
    period('later', 'Holidays', '2026-12-20', '2026-12-31'),
  ]

  it('divides by the days already over, and skips periods not started', () => {
    const r = avgDailyPerPeriod(data, periods, card('avg-daily-per-period'), DEC, NOW)
    expect(r.status).toBe('ok')
    if (r.status !== 'ok') return
    expect(r.bars).toHaveLength(1)
    expect(r.bars[0].label).toBe('December')
    expect(r.bars[0].value).toBeCloseTo(400 / 9)
  })

  it('merges same-named periods by adding totals and days', () => {
    const twice = [period('a', 'Trip', '2026-11-01', '2026-11-02'), period('b', 'Trip', '2026-11-04', '2026-11-05')]
    const r = avgDailyPerPeriod(data, twice, card('avg-daily-per-period'), NOV, NOW)
    // 1st: 40, 4th: 40, 5th: 60 → 140 over 4 days
    expect(r.status === 'ok' && r.bars[0].value).toBeCloseTo(35)
  })

  it('applies the period the card is set to', () => {
    const r = avgDailyPerPeriod(data, periods, card('avg-daily-per-period', { periodId: 'dec' }), DEC, NOW)
    expect(r).toMatchObject({ status: 'ok', pinnedLabel: 'December' })
  })

  it('says when that period was deleted', () => {
    const r = avgDailyPerPeriod(data, periods, card('avg-daily-per-period', { periodId: 'gone' }), DEC, NOW)
    expect(r.status).toBe('deleted')
  })
})

describe('category cards', () => {
  it('rank expenses only, even on a legacy "both" card', () => {
    const r = topCategories(data, card('top-categories', { direction: 'both' }), NOV)
    expect(r.map(c => c.name)).not.toContain('Salary')
  })

  it('count a transaction once, in its main (first) category, so parts add up to the total', () => {
    const r = topCategories(data, card('top-categories', { topN: 10 }), DEC)
    expect(r).toEqual([{ name: 'Food', value: 280 }, { name: 'Transport', value: 120 }])
    expect(r.reduce((s, c) => s + c.value, 0)).toBe(totalCard(data, card('total'), DEC, NOW).total)
  })

  it('can count every category instead, as overlapping tags', () => {
    const r = topCategories(data, card('top-categories', { topN: 10, categoryMode: 'all' }), DEC)
    expect(r.find(c => c.name === 'Restaurant')?.value).toBe(80)
    expect(r.find(c => c.name === 'Travel')?.value).toBe(120)
  })

  it('always use main categories for a pie, whose slices must add up', () => {
    const pie = { ...card('top-categories', { topN: 10, categoryMode: 'all' }), chartType: 'pie' as const }
    expect(topCategories(data, pie, DEC).map(c => c.name)).toEqual(['Food', 'Transport'])
  })

  it('show uncategorised spending instead of dropping it', () => {
    const r = topCategories([...data, tx('2026-12-02', 15, 'expense', [])], card('top-categories', { topN: 10 }), DEC)
    expect(r).toContainEqual({ name: 'Uncategorised', value: 15 })
  })

  it('give per-day amounts per period over elapsed days', () => {
    const tabs = topCategoryPerPeriod(data, [period('dec', 'December', '2026-12-01', '2026-12-31')], card('top-category-per-period'), DEC, NOW)
    expect(tabs[0].bars[0]).toEqual({ category: 'Food', amount: 280 / 9 })
  })

  it('break a category down by label, largest category first', () => {
    const tabs = categoryBreakdown(data, card('category-breakdown'), DEC)
    expect(tabs[0].label).toBe('Food')
    expect(tabs[0].bars).toEqual([{ name: 'Groceries', amount: 200 }, { name: 'Bistro', amount: 80 }])
    expect(tabs.map(t => t.label)).toEqual(['Food', 'Transport'])
    expect(categoryBreakdown(data, card('category-breakdown', { categoryMode: 'all' }), DEC).map(t => t.label))
      .toEqual(['Food', 'Transport', 'Travel', 'Restaurant'])
  })
})

describe('budgets', () => {
  const food = { id: 'b', category: 'Food', amount: 300 }

  it('compare each monthly budget with the month\'s expenses in its category', () => {
    expect(budgetVsActual(data, [food], [], DEC, NOW))
      .toEqual([{ label: 'Food', Budget: 300, Actual: 280, carried: 0, span: 'Dec 2026' }])
  })

  it('count an expense in every category it has', () => {
    const r = budgetVsActual(data, [{ id: 'r', category: 'Restaurant', amount: 50 }], [], DEC, NOW)
    expect(r[0].Actual).toBe(80)
  })

  it('carry overspending forward only when asked, from the chosen month', () => {
    // November: 460 spent on Food against 300, so 160 over
    const months = [NOV, DEC]
    expect(months.map(m => budgetVsActual(data, [food], [], m, NOW)[0].carried)).toEqual([0, 0])
    const carrying = { ...food, carryFrom: '2026-11-20' }
    const [nov, dec] = months.map(m => budgetVsActual(data, [carrying], [], m, NOW)[0])
    expect(nov.carried).toBe(0)
    expect(dec).toMatchObject({ carried: 160, Budget: 140, Actual: 280 })
    // Starting in December, November's overspending is not carried
    expect(budgetVsActual(data, [{ ...food, carryFrom: '2026-12-01' }], [], DEC, NOW)[0].carried).toBe(0)
  })

  it('never carry unspent budget, and let underspending pay back what was carried', () => {
    const big = { ...food, amount: 1000, carryFrom: '2026-10-01' }
    expect(budgetStatus(data, [], big, { ...monthInterval(DEC), name: '' }).available).toBe(1000)
    // October: nothing spent. November: 460 of 400 → 60 over. December: 280 of 340 → clears it.
    const tight = { ...food, amount: 400, carryFrom: '2026-10-01' }
    expect(budgetStatus(data, [], tight, { ...monthInterval(DEC), name: '' }).carried).toBe(60)
    const jan = new Date(2027, 0, 1)
    expect(budgetStatus(data, [], tight, { ...monthInterval(jan), name: '' }).carried).toBe(0)
  })

  it('stop the budget bar at zero when more than a whole budget was overspent', () => {
    const small = { ...food, amount: 100, carryFrom: '2026-11-01' }
    // November: 460 of 100 → 360 carried, more than December's 100
    expect(budgetVsActual(data, [small], [], DEC, NOW)[0]).toMatchObject({ carried: 360, Budget: 0 })
  })

  describe('per period', () => {
    const trips = [
      period('p1', 'Trip', '2026-11-01', '2026-11-07'),
      period('p2', 'Trip', '2026-12-01', '2026-12-05'),
      period('p3', 'Trip', '2026-12-20', '2026-12-24'),
      period('w', 'Work', '2026-12-01', '2026-12-31'),
    ]
    const tripFood = { id: 't', category: 'Food', amount: 100, periodLabel: 'Trip' }

    it('apply to the latest period with that name that has started in the month', () => {
      // 1–5 Dec: 50 + 50 + 80 + 50
      expect(budgetVsActual(data, [tripFood], trips, DEC, NOW))
        .toEqual([{ label: 'Food (Trip)', Budget: 100, Actual: 230, carried: 0, span: '1–5 Dec' }])
      // Viewed from after the 20th, the later trip is shown
      expect(budgetVsActual(data, [tripFood], trips, DEC, new Date(2026, 11, 21))[0].span).toBe('20–24 Dec')
    })

    it('are left off a month with no period of that name', () => {
      expect(budgetVsActual(data, [tripFood], trips, new Date(2026, 9, 1), NOW)).toEqual([])
    })

    it('carry overspending from one period to the next one with the same name', () => {
      // 1–7 Nov: 40 + 40 + 40 + 60 = 180 against 100 → 80 over
      const r = budgetVsActual(data, [{ ...tripFood, carryFrom: '2026-11-01' }], trips, DEC, NOW)[0]
      expect(r).toMatchObject({ carried: 80, Budget: 20 })
    })

    it('report where a budget stands today, even with no period this month', () => {
      const s = currentBudgetStatus(data, trips, tripFood, new Date(2027, 1, 1))
      expect(s?.span.name).toBe('20–24 Dec')
      expect(currentBudgetStatus(data, [], tripFood, NOW)).toBeNull()
    })
  })
})
