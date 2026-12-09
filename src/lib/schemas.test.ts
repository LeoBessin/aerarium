import { describe, expect, it } from 'vitest'
import { aerariumData, describeIssues, periodInput, settingsInput, transactionInput } from './schemas'

const tx = { label: 'Coffee', amount: 3.5, type: 'expense', date: '2026-12-01', categories: ['Food'] }

describe('transactionInput', () => {
  it('accepts a normal transaction and rounds to cents', () => {
    expect(transactionInput.parse({ ...tx, amount: 3.456 }).amount).toBe(3.46)
  })

  it.each([
    ['a negative amount', { amount: -5 }],
    ['a zero amount', { amount: 0 }],
    ['an amount sent as text', { amount: '3.50' }],
    ['NaN', { amount: Number.NaN }],
    ['an impossible date', { date: '2026-02-30' }],
    ['a date with a time', { date: '2026-12-01T10:00:00Z' }],
    ['an empty label', { label: '   ' }],
    ['an unknown type', { type: 'transfer' }],
  ])('rejects %s', (_, patch) => {
    expect(transactionInput.safeParse({ ...tx, ...patch }).success).toBe(false)
  })

  it('trims labels and removes duplicate categories', () => {
    const r = transactionInput.parse({ ...tx, label: '  Coffee ', categories: ['Food', ' Food', 'Drinks'] })
    expect(r).toMatchObject({ label: 'Coffee', categories: ['Food', 'Drinks'] })
  })
})

describe('periodInput', () => {
  const p = { label: 'Trip', color: '#5e6ad2', startDate: '2026-12-01', endDate: '2026-12-10' }
  it('accepts a one-day period', () => {
    expect(periodInput.safeParse({ ...p, endDate: p.startDate }).success).toBe(true)
  })
  it('rejects an end before the start, and says where', () => {
    const r = periodInput.safeParse({ ...p, endDate: '2026-11-30' })
    expect(r.success).toBe(false)
    if (!r.success) expect(describeIssues(r.error)).toBe('endDate: must not be before the start date')
  })
})

describe('settingsInput', () => {
  it.each(['EUR', 'USD', 'JPY'])('accepts %s', currency => {
    expect(settingsInput.safeParse({ currency }).success).toBe(true)
  })
  it.each(['eur', 'EURO', 'ZZ1', 'XYZ'])('rejects %s', currency => {
    expect(settingsInput.safeParse({ currency }).success).toBe(false)
  })
})

describe('aerariumData (restore)', () => {
  const valid = {
    transactions: [{ ...tx, id: 't1' }],
    periods: [],
    budgets: [{ id: 'b1', category: 'Food', amount: 300 }],
    dashboard: [{ id: 'c1', title: 'Old', type: 'spend-over-time', chartType: 'bar', config: {}, layout: { x: 0, y: 0, w: 4, h: 3 } }],
    settings: { currency: 'EUR' },
  }

  it('accepts an export, filling in import rules for files that predate them', () => {
    const r = aerariumData.parse(valid)
    expect(r.importRules).toEqual([])
  })

  it('migrates the old card type name', () => {
    expect(aerariumData.parse(valid).dashboard[0].type).toBe('daily-breakdown')
  })

  it('rejects wrong types where the old check only looked for keys', () => {
    expect(aerariumData.safeParse({ ...valid, transactions: 'x' }).success).toBe(false)
  })

  it('rejects duplicate ids, which would make edits hit the wrong record', () => {
    const r = aerariumData.safeParse({ ...valid, transactions: [{ ...tx, id: 'same' }, { ...tx, id: 'same' }] })
    expect(r.success).toBe(false)
    if (!r.success) expect(describeIssues(r.error)).toContain('transactions[1].id: duplicate id "same"')
  })

  it('points at the bad record', () => {
    const r = aerariumData.safeParse({ ...valid, transactions: [{ ...tx, id: 't1' }, { ...tx, id: 't2', amount: -1 }] })
    expect(r.success).toBe(false)
    if (!r.success) expect(describeIssues(r.error)).toBe('transactions[1].amount: must be above zero')
  })

  it('ignores keys it does not know (a "__proto__" key pollutes nothing)', () => {
    const r = aerariumData.parse(JSON.parse(JSON.stringify(valid).replace('{', '{"__proto__":{"polluted":true},')))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.keys(r)).not.toContain('__proto__')
  })
})
