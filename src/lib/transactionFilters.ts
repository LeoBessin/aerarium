/**
 * Filtering, totals and CSV export for the transactions table. Pure functions;
 * the filters live in the URL query, so a filtered view can be bookmarked or
 * linked to.
 */
import { endOfMonth, endOfYear, format, startOfMonth, startOfYear, subMonths } from 'date-fns'
import type { Account, Transaction } from '@/types'
import { mainCategory, UNCATEGORISED } from '@/lib/metrics'
import { roundCents } from '@/lib/money'

export type TypeFilter = 'all' | 'income' | 'expense'

export interface TxFilters {
  /** Free text: label or category, or an amount ("12,50", ">100", "<=20"). */
  q: string
  type: TypeFilter
  /** yyyy-mm-dd, inclusive; '' for no bound. */
  from: string
  to: string
  /** Any of these (UNCATEGORISED matches transactions without one); empty for all. */
  categories: string[]
  /** Account ids (NO_ACCOUNT matches transactions without one); empty for all. */
  accounts: string[]
}

/** Account filter value for transactions that aren't in any account. */
export const NO_ACCOUNT = 'none'

export const NO_FILTERS: TxFilters = { q: '', type: 'all', from: '', to: '', categories: [], accounts: [] }

const ISO = /^\d{4}-\d{2}-\d{2}$/

export function filtersFromParams(params: URLSearchParams): TxFilters {
  const type = params.get('type')
  const date = (key: string) => {
    const v = params.get(key) ?? ''
    return ISO.test(v) ? v : ''
  }
  return {
    q: params.get('q') ?? '',
    type: type === 'income' || type === 'expense' ? type : 'all',
    from: date('from'),
    to: date('to'),
    categories: params.getAll('cat').filter(Boolean),
    accounts: params.getAll('acct').filter(Boolean),
  }
}

/** Only what differs from the defaults, so a plain /transactions stays plain. */
export function filtersToParams(f: TxFilters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.q) p.set('q', f.q)
  if (f.type !== 'all') p.set('type', f.type)
  if (f.from) p.set('from', f.from)
  if (f.to) p.set('to', f.to)
  f.categories.forEach(c => p.append('cat', c))
  f.accounts.forEach(a => p.append('acct', a))
  return p
}

export const isFiltered = (f: TxFilters) =>
  !!(f.q || f.type !== 'all' || f.from || f.to || f.categories.length || f.accounts.length)

// ── Search ─────────────────────────────────────────────────────────────────

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** "12,50" or "12.5" → 12.5; null when the text isn't a plain amount. */
function parseQueryAmount(s: string): number | null {
  const v = s.trim().replace(/\s/g, '').replace(',', '.')
  return /^\d+(\.\d+)?$/.test(v) ? roundCents(Number(v)) : null
}

/** Build a predicate for the search box. */
export function searchMatcher(q: string): (t: Transaction) => boolean {
  const query = q.trim()
  if (!query) return () => true

  // An amount comparison: ">100", "<= 20", "=12,50"
  const cmp = query.match(/^(>=|<=|>|<|=)\s*(.+)$/)
  if (cmp) {
    const n = parseQueryAmount(cmp[2])
    if (n !== null) {
      const op = cmp[1]
      return t =>
        op === '>' ? t.amount > n : op === '>=' ? t.amount >= n
          : op === '<' ? t.amount < n : op === '<=' ? t.amount <= n : t.amount === n
    }
  }

  // Text, accent- and case-insensitive; a plain number also matches that exact amount
  const text = fold(query)
  const amount = parseQueryAmount(query)
  return t =>
    fold(t.label).includes(text) ||
    t.categories.some(c => fold(c).includes(text)) ||
    (amount !== null && t.amount === amount)
}

export function applyFilters(transactions: Transaction[], f: TxFilters): Transaction[] {
  const matches = searchMatcher(f.q)
  const cats = new Set(f.categories)
  const accounts = new Set(f.accounts)
  return transactions.filter(t =>
    (!accounts.size || accounts.has(t.accountId ?? NO_ACCOUNT)) &&
    (f.type === 'all' || t.type === f.type) &&
    (!f.from || t.date >= f.from) &&
    (!f.to || t.date <= f.to) &&
    (!cats.size || (t.categories.length ? t.categories.some(c => cats.has(c)) : cats.has(UNCATEGORISED))) &&
    matches(t),
  )
}

// ── Date presets ───────────────────────────────────────────────────────────

export type DatePreset = 'all' | 'this-month' | 'last-month' | 'this-year' | 'last-12-months'

export const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'last-12-months', label: 'Last 12 months' },
  { id: 'this-year', label: 'This year' },
]

export function presetRange(preset: DatePreset, now: Date): { from: string; to: string } {
  const d = (x: Date) => format(x, 'yyyy-MM-dd')
  switch (preset) {
    case 'all': return { from: '', to: '' }
    case 'this-month': return { from: d(startOfMonth(now)), to: d(endOfMonth(now)) }
    case 'last-month': {
      const m = subMonths(now, 1)
      return { from: d(startOfMonth(m)), to: d(endOfMonth(m)) }
    }
    case 'last-12-months': return { from: d(startOfMonth(subMonths(now, 11))), to: d(endOfMonth(now)) }
    case 'this-year': return { from: d(startOfYear(now)), to: d(endOfYear(now)) }
  }
}

/** The preset a from/to pair corresponds to, or null for a custom range. */
export function matchingPreset(from: string, to: string, now: Date): DatePreset | null {
  return DATE_PRESETS.find(p => {
    const r = presetRange(p.id, now)
    return r.from === from && r.to === to
  })?.id ?? null
}

// ── Totals ─────────────────────────────────────────────────────────────────

export function totals(transactions: Transaction[]) {
  let income = 0
  let expense = 0
  for (const t of transactions) {
    if (t.type === 'income') income += t.amount
    else expense += t.amount
  }
  income = roundCents(income)
  expense = roundCents(expense)
  return { count: transactions.length, income, expense, net: roundCents(income - expense) }
}

// ── CSV export ─────────────────────────────────────────────────────────────

/**
 * Text that a spreadsheet would run as a formula ("=HYPERLINK(…)", "+…",
 * "@…") gets a leading apostrophe. Labels come from bank files, so they
 * aren't trusted. Numbers are written separately and never escaped.
 */
function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/**
 * Comma-separated, dot decimals, signed amounts (expenses negative), one row
 * per transaction, oldest first. Starts with a byte-order mark so Excel reads
 * accents as UTF-8.
 */
export function toCsv(transactions: Transaction[], accounts: Account[] = []): string {
  // The Account column only when accounts are in use
  const withAccount = accounts.length > 0
  const accountName = (id?: string) => accounts.find(a => a.id === id)?.name ?? ''
  const header = ['Date', 'Label', 'Type', 'Amount', 'Main category', 'Other categories', ...(withAccount ? ['Account'] : [])]
  const rows = [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label))
    .map(t => [
      t.date,
      csvText(t.label),
      t.type,
      (t.type === 'income' ? t.amount : -t.amount).toFixed(2),
      csvText(t.categories.length ? mainCategory(t) : ''),
      csvText(t.categories.slice(1).join('; ')),
      ...(withAccount ? [csvText(accountName(t.accountId))] : []),
    ].join(','))
  return '﻿' + [header.join(','), ...rows].join('\r\n') + '\r\n'
}
