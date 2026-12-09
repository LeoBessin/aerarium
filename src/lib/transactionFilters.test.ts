import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/types'
import {
  NO_FILTERS, applyFilters, filtersFromParams, filtersToParams, matchingPreset, presetRange,
  searchMatcher, toCsv, totals, NO_ACCOUNT,
} from './transactionFilters'

const tx = (id: string, date: string, label: string, amount: number, type: 'income' | 'expense', categories: string[] = []): Transaction =>
  ({ id, label, amount, type, date, categories })

const data = [
  tx('1', '2026-11-03', 'Café Olé', 3.5, 'expense', ['Food', 'Restaurant']),
  tx('2', '2026-11-28', 'Salary', 2500, 'income', ['Salary']),
  tx('3', '2026-12-01', 'Groceries', 120.4, 'expense', ['Food']),
  tx('4', '2026-12-05', 'Train', 45, 'expense', ['Transport', 'Travel']),
  tx('5', '2026-12-06', 'Cash', 20, 'expense', []),
]
const ids = (list: Transaction[]) => list.map(t => t.id)

describe('URL round trip', () => {
  it('keeps every filter and drops defaults', () => {
    const f = {
      q: 'café', type: 'expense' as const, from: '2026-12-01', to: '2026-12-31',
      categories: ['Food', 'Travel'], accounts: ['a1', NO_ACCOUNT],
    }
    expect(filtersFromParams(filtersToParams(f))).toEqual(f)
    expect(filtersToParams(NO_FILTERS).toString()).toBe('')
  })

  it('ignores junk in the URL', () => {
    expect(filtersFromParams(new URLSearchParams('type=transfer&from=yesterday'))).toEqual(NO_FILTERS)
  })
})

describe('search', () => {
  it('matches label and category, ignoring case and accents', () => {
    expect(ids(data.filter(searchMatcher('cafe ole')))).toEqual(['1'])
    expect(ids(data.filter(searchMatcher('TRAVEL')))).toEqual(['4'])
  })

  it('matches an exact amount written either way', () => {
    expect(ids(data.filter(searchMatcher('120,40')))).toEqual(['3'])
    expect(ids(data.filter(searchMatcher('3.5')))).toEqual(['1'])
  })

  it('compares amounts', () => {
    expect(ids(data.filter(searchMatcher('>100')))).toEqual(['2', '3'])
    expect(ids(data.filter(searchMatcher('<= 20')))).toEqual(['1', '5'])
  })
})

describe('applyFilters', () => {
  it('combines date range (inclusive), type and categories', () => {
    const r = applyFilters(data, { ...NO_FILTERS, from: '2026-12-01', to: '2026-12-05', type: 'expense' })
    expect(ids(r)).toEqual(['3', '4'])
  })

  it('matches any selected category, main or not', () => {
    expect(ids(applyFilters(data, { ...NO_FILTERS, categories: ['Restaurant', 'Transport'] }))).toEqual(['1', '4'])
  })

  it('can select transactions without a category', () => {
    expect(ids(applyFilters(data, { ...NO_FILTERS, categories: ['Uncategorised'] }))).toEqual(['5'])
  })

  it('filters by account, including transactions in none', () => {
    const inAccounts = data.map((t, i) => (i < 2 ? { ...t, accountId: 'bank' } : i === 2 ? { ...t, accountId: 'cash' } : t))
    expect(ids(applyFilters(inAccounts, { ...NO_FILTERS, accounts: ['bank'] }))).toEqual(['1', '2'])
    expect(ids(applyFilters(inAccounts, { ...NO_FILTERS, accounts: ['cash', NO_ACCOUNT] }))).toEqual(['3', '4', '5'])
  })
})

describe('date presets', () => {
  const now = new Date(2026, 11, 9)
  it('compute ranges from today', () => {
    expect(presetRange('this-month', now)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(presetRange('last-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(presetRange('last-12-months', now)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })
  it('recognise a range that matches one', () => {
    expect(matchingPreset('2026-11-01', '2026-11-30', now)).toBe('last-month')
    expect(matchingPreset('2026-11-02', '2026-11-30', now)).toBeNull()
  })
})

describe('totals', () => {
  it('add income and expenses separately, in cents', () => {
    const r = totals([...data, tx('6', '2026-12-07', 'x', 0.1, 'expense'), tx('7', '2026-12-07', 'y', 0.2, 'expense')])
    expect(r).toEqual({ count: 7, income: 2500, expense: 189.2, net: 2310.8 })
  })
})

describe('toCsv', () => {
  const lines = (csv: string) => csv.replace(/^﻿/, '').trimEnd().split('\r\n')

  it('writes signed amounts, main and other categories, oldest first', () => {
    const l = lines(toCsv([data[3], data[0], data[1]]))
    expect(l[0]).toBe('Date,Label,Type,Amount,Main category,Other categories')
    expect(l[1]).toBe('2026-11-03,Café Olé,expense,-3.50,Food,Restaurant')
    expect(l[2]).toBe('2026-11-28,Salary,income,2500.00,Salary,')
    expect(l[3]).toBe('2026-12-05,Train,expense,-45.00,Transport,Travel')
  })

  it('starts with a byte-order mark for Excel', () => {
    expect(toCsv([]).charCodeAt(0)).toBe(0xfeff)
  })

  it('quotes commas, quotes and line breaks', () => {
    const l = lines(toCsv([tx('x', '2026-12-01', 'Dinner, "Chez Paul"', 10, 'expense')]))
    expect(l[1]).toBe('2026-12-01,"Dinner, ""Chez Paul""",expense,-10.00,,')
  })

  it('adds an Account column once accounts exist', () => {
    const l = lines(toCsv([{ ...data[0], accountId: 'a' }, data[1]], [{ id: 'a', name: 'Bank', color: '#000000', openingBalance: 0 }]))
    expect(l[0]).toBe('Date,Label,Type,Amount,Main category,Other categories,Account')
    expect(l[1]).toBe('2026-11-03,Café Olé,expense,-3.50,Food,Restaurant,Bank')
    expect(l[2]).toMatch(/,$/)
  })

  it('defuses text a spreadsheet would run as a formula', () => {
    const l = lines(toCsv([tx('x', '2026-12-01', '=HYPERLINK("http://evil")', 1, 'expense', ['@cat'])]))
    expect(l[1]).toBe(`2026-12-01,"'=HYPERLINK(""http://evil"")",expense,-1.00,'@cat,`)
  })
})
