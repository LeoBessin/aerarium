import { describe, expect, it } from 'vitest'
import type { Account, Transaction, Transfer } from '@/types'
import { balanceHistory, balanceOn, balances, monthEndDay } from './accounts'

const NOW = new Date(2026, 11, 9, 15, 0)

const account = (id: string, openingBalance = 0, archived = false): Account =>
  ({ id, name: id, color: '#5e6ad2', openingBalance, ...(archived ? { archived } : {}) })
const bank = account('bank', 1000)
const savings = account('savings', 5000)
const old = account('old', 0, true)

let n = 0
const tx = (date: string, amount: number, type: 'income' | 'expense', accountId?: string): Transaction =>
  ({ id: `t${++n}`, label: 'x', amount, type, date, categories: [], ...(accountId ? { accountId } : {}) })
const transfer = (date: string, amount: number, fromAccountId: string, toAccountId: string): Transfer =>
  ({ id: `tr${++n}`, date, amount, fromAccountId, toAccountId })

const transactions = [
  tx('2026-10-01', 2000, 'income', 'bank'),
  tx('2026-10-15', 300.1, 'expense', 'bank'),
  tx('2026-11-02', 50, 'expense'), // in no account: counts nowhere
  tx('2026-12-05', 100.2, 'expense', 'bank'),
  tx('2026-12-20', 40, 'expense', 'bank'), // later this month
]
const transfers = [transfer('2026-11-30', 500, 'bank', 'savings')]

describe('balanceOn', () => {
  it('adds income, takes off expenses and moves transfers, from the opening balance', () => {
    expect(balanceOn(bank, transactions, transfers)).toBe(2059.7)
    expect(balanceOn(savings, transactions, transfers)).toBe(5500)
  })

  it('stops at the given day, inclusive', () => {
    expect(balanceOn(bank, transactions, transfers, '2026-11-29')).toBe(2699.9)
    expect(balanceOn(bank, transactions, transfers, '2026-11-30')).toBe(2199.9)
    expect(balanceOn(savings, transactions, transfers, '2026-09-30')).toBe(5000)
  })

  it('keeps cents exact', () => {
    expect(balanceOn(bank, transactions, [], '2026-12-05')).toBe(2599.7)
  })
})

describe('balances', () => {
  it('lists archived accounts last', () => {
    expect(balances([old, bank, savings], transactions, transfers).map(b => b.account.id)).toEqual(['bank', 'savings', 'old'])
  })
})

describe('monthEndDay', () => {
  it('is today for the current month, so entries dated later this month are left out', () => {
    expect(monthEndDay(new Date(2026, 11, 1), NOW)).toBe('2026-12-09')
    expect(monthEndDay(new Date(2026, 10, 1), NOW)).toBe('2026-11-30')
  })
})

describe('balanceHistory', () => {
  it('gives the total at the end of each month, up to today', () => {
    const h = balanceHistory([bank, savings], transactions, transfers, new Date(2026, 11, 1), NOW, 4)
    expect(h).toEqual([
      { label: 'Sep 26', value: 6000 },
      { label: 'Oct 26', value: 7699.9 },
      { label: 'Nov 26', value: 7699.9 }, // a transfer doesn't change the total
      { label: 'Dec 26', value: 7599.7 },
    ])
  })

  it('leaves out months that haven\'t started', () => {
    expect(balanceHistory([bank], transactions, transfers, new Date(2027, 1, 1), NOW, 3).map(p => p.label)).toEqual(['Dec 26'])
  })
})
