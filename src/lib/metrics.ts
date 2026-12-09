/**
 * What each dashboard card computes, as pure functions: transactions and a
 * month in, numbers out. The card components only draw the result. Every
 * function that depends on today takes `now`, so tests can pin it.
 *
 * Conventions shared by all cards:
 * - Dates are yyyy-mm-dd, read as local days.
 * - A transaction's first category is its main one. Category cards count it
 *   once, there, so their parts add up to the total; a card set to
 *   categoryMode 'all' counts it fully in every category instead (tags view).
 *   Budgets match any of a transaction's categories.
 * - Ranges include both their first and last day.
 */
import {
  parseISO, isWithinInterval, format, startOfMonth, endOfMonth, subMonths, eachDayOfInterval,
  addDays, endOfDay, getDaysInMonth, isSameMonth,
} from 'date-fns'
import type { Budget, CardConfig, DashboardCard, Period, Transaction } from '@/types'
import { getDaysInRange } from '@/lib/utils'

export interface Interval { start: Date; end: Date }

/** Shown for transactions that have no category, so category charts still add up. */
export const UNCATEGORISED = 'Uncategorised'

/** The category a transaction is counted in by default: its first one. */
export const mainCategory = (t: Transaction) => t.categories[0] ?? UNCATEGORISED

/** The categories a transaction counts in on a category card. */
export function countedCategories(t: Transaction, config: CardConfig): string[] {
  if (config.categoryMode === 'all') return t.categories.length ? t.categories : [UNCATEGORISED]
  return [mainCategory(t)]
}

/** Income counts up, expenses count down. */
export const signed = (t: Transaction) => (t.type === 'income' ? t.amount : -t.amount)

export const monthInterval = (month: Date): Interval => ({ start: startOfMonth(month), end: endOfMonth(month) })

/**
 * Category cards rank amounts of one kind: adding income and expenses together
 * would put a salary next to groceries as if they were the same thing. Cards
 * saved with 'both' before that option was removed read as expenses.
 */
export function categoryDirection(config: CardConfig): 'income' | 'expense' {
  return config.direction === 'income' ? 'income' : 'expense'
}

/** Transactions in a date range that match a card's direction and categories. */
export function filterTransactions(transactions: Transaction[], interval: Interval, config: CardConfig) {
  return transactions.filter(t =>
    isWithinInterval(parseISO(t.date), interval) &&
    (!config.direction || config.direction === 'both' || t.type === config.direction) &&
    (!config.categories?.length || t.categories.some(c => config.categories!.includes(c))),
  )
}

/**
 * What a month-over-month trend compares. For a past month: the whole month
 * against the whole month before. For the current month, which is only partly
 * over: the 1st to today against the 1st to the same day of the previous
 * month (capped at that month's length), so the 9th of December is compared
 * with 1–9 November rather than all of November.
 */
export function trendWindows(month: Date, now: Date) {
  const start = startOfMonth(month)
  const prevStart = startOfMonth(subMonths(month, 1))
  const prevLabel = format(prevStart, 'MMM')
  if (!isSameMonth(month, now)) {
    return {
      current: monthInterval(month),
      previous: monthInterval(prevStart),
      label: prevLabel,
    }
  }
  const day = Math.min(now.getDate(), getDaysInMonth(prevStart))
  return {
    current: { start, end: endOfDay(now) },
    previous: { start: prevStart, end: endOfDay(addDays(prevStart, day - 1)) },
    label: day === 1 ? `${prevLabel} 1` : `${prevLabel} 1–${day}`,
  }
}

/**
 * The part of a period that falls in the viewed month and has already happened,
 * with its length in days. Null when none of it has: a period later this month
 * must not divide its spending by days still to come.
 */
export function elapsedSlice(p: Period, month: Date, now: Date): (Interval & { days: number }) | null {
  const { start: mStart, end: mEnd } = monthInterval(month)
  const pStart = parseISO(p.startDate)
  const pEnd = endOfDay(parseISO(p.endDate))
  const start = pStart < mStart ? mStart : pStart
  const end = [pEnd, mEnd, endOfDay(now)].reduce((a, b) => (b < a ? b : a))
  if (start > end) return null
  const days = getDaysInRange(format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd'))
  return { start, end, days }
}

// ── Total ──────────────────────────────────────────────────────────────────

export interface TotalResult {
  direction: 'income' | 'expense' | 'both'
  total: number
  /** Percentage change against the comparison window; null when there's nothing to compare with. */
  trend: { pct: number; good: boolean; label: string } | null
}

export function totalCard(transactions: Transaction[], card: DashboardCard, month: Date, now: Date): TotalResult {
  const direction = card.config.direction ?? 'expense'
  // 'both' is no longer offered by the builder; older cards that use it show the
  // net (income minus expenses), not the two added together.
  const sum = (list: Transaction[]) =>
    list.reduce((s, t) => s + (direction === 'both' ? signed(t) : t.amount), 0)
  const config = { ...card.config, direction }

  const total = sum(filterTransactions(transactions, monthInterval(month), config))
  if (direction === 'both') return { direction, total, trend: null }

  const windows = trendWindows(month, now)
  const current = sum(filterTransactions(transactions, windows.current, config))
  const previous = sum(filterTransactions(transactions, windows.previous, config))
  if (previous <= 0 || current === previous) return { direction, total, trend: null }
  const pct = ((current - previous) / previous) * 100
  // More income is good news; more spending is not
  return { direction, total, trend: { pct, good: direction === 'income' ? pct > 0 : pct < 0, label: windows.label } }
}

// ── Net balance ────────────────────────────────────────────────────────────

export interface NetResult {
  income: number
  expense: number
  net: number
  /** Net so far against the same span of the previous month; null when that had no transactions. */
  delta: { amount: number; label: string } | null
}

export function netCard(transactions: Transaction[], card: DashboardCard, month: Date, now: Date): NetResult {
  const config = { ...card.config, direction: 'both' as const }
  const totals = (interval: Interval) => {
    const list = filterTransactions(transactions, interval, config)
    let income = 0, expense = 0
    list.forEach(t => { if (t.type === 'income') income += t.amount; else expense += t.amount })
    return { income, expense, net: income - expense, count: list.length }
  }
  const cur = totals(monthInterval(month))
  const windows = trendWindows(month, now)
  const prev = totals(windows.previous)
  const amount = totals(windows.current).net - prev.net
  return {
    income: cur.income,
    expense: cur.expense,
    net: cur.net,
    delta: prev.count > 0 && amount !== 0 ? { amount, label: windows.label } : null,
  }
}

// ── Top categories ─────────────────────────────────────────────────────────

export function topCategories(transactions: Transaction[], card: DashboardCard, month: Date) {
  const config = { ...card.config, direction: categoryDirection(card.config) }
  const totals: Record<string, number> = {}
  // A pie of overlapping tags doesn't add up, so a pie always uses main categories
  const counting = card.chartType === 'pie' ? { ...config, categoryMode: 'main' as const } : config
  filterTransactions(transactions, monthInterval(month), config).forEach(t => {
    countedCategories(t, counting).forEach(c => { totals[c] = (totals[c] ?? 0) + t.amount })
  })
  return Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, card.config.topN ?? 5)
    .map(([name, value]) => ({ name, value }))
}

// ── Daily breakdown ────────────────────────────────────────────────────────

/** Running balance (income minus expenses) at the end of each day of the month. */
export function dailyBreakdown(transactions: Transaction[], card: DashboardCard, month: Date) {
  const interval = monthInterval(month)
  const list = filterTransactions(transactions, interval, card.config)
  const byDay: Record<string, number> = {}
  list.forEach(t => { byDay[t.date] = (byDay[t.date] ?? 0) + signed(t) })
  let running = 0
  const series = eachDayOfInterval(interval).map(day => {
    running += byDay[format(day, 'yyyy-MM-dd')] ?? 0
    return { label: format(day, 'd'), value: running }
  })
  return { series, count: list.length }
}

// ── Average daily per period ───────────────────────────────────────────────

export type AvgDailyResult =
  | { status: 'deleted' }
  | { status: 'ok'; pinnedLabel: string | null; bars: { label: string; value: number; color: string }[] }

/**
 * Average daily spending (or income) per period, over the days of the period
 * that are in the month and already over. Periods with the same name are
 * merged: their totals and their days are added, then divided.
 */
export function avgDailyPerPeriod(
  transactions: Transaction[], periods: Period[], card: DashboardCard, month: Date, now: Date,
): AvgDailyResult {
  const periodId = card.config.periodId
  const pinned = periodId ? periods.find(p => p.id === periodId) : undefined
  if (periodId && !pinned) return { status: 'deleted' }
  const type = card.config.direction === 'income' ? 'income' : 'expense'

  const grouped = new Map<string, { total: number; days: number; color: string }>()
  for (const p of pinned ? [pinned] : periods) {
    const slice = elapsedSlice(p, month, now)
    if (!slice) continue
    const total = transactions
      .filter(t => t.type === type && isWithinInterval(parseISO(t.date), slice))
      .reduce((s, t) => s + t.amount, 0)
    const g = grouped.get(p.label) ?? { total: 0, days: 0, color: p.color }
    g.total += total
    g.days += slice.days
    grouped.set(p.label, g)
  }
  const bars = [...grouped]
    .map(([label, g]) => ({ label, value: g.total / g.days, color: g.color }))
    .filter(b => b.value > 0)
  return { status: 'ok', pinnedLabel: pinned?.label ?? null, bars }
}

// ── Budget vs actual ───────────────────────────────────────────────────────

/** Each budget against the month's expenses in its category. */
export function budgetVsActual(transactions: Transaction[], budgets: Budget[], month: Date) {
  const inMonth = filterTransactions(transactions, monthInterval(month), { direction: 'expense' })
  return budgets.map(b => ({
    label: b.category,
    Budget: b.amount,
    Actual: inMonth.filter(t => t.categories.includes(b.category)).reduce((s, t) => s + t.amount, 0),
  }))
}

// ── Top category per period ────────────────────────────────────────────────

/** Per period name: each category's amount per elapsed day, largest first. */
export function topCategoryPerPeriod(
  transactions: Transaction[], periods: Period[], card: DashboardCard, month: Date, now: Date,
) {
  const type = categoryDirection(card.config)
  const grouped = new Map<string, { amounts: Record<string, number>; days: number }>()
  for (const p of periods) {
    const slice = elapsedSlice(p, month, now)
    if (!slice) continue
    const g = grouped.get(p.label) ?? { amounts: {}, days: 0 }
    g.days += slice.days
    transactions
      .filter(t => t.type === type && isWithinInterval(parseISO(t.date), slice))
      .forEach(t => countedCategories(t, card.config).forEach(c => { g.amounts[c] = (g.amounts[c] ?? 0) + t.amount }))
    grouped.set(p.label, g)
  }
  return [...grouped].map(([label, g]) => ({
    label,
    bars: Object.entries(g.amounts)
      .sort((a, b) => b[1] - a[1])
      .map(([category, total]) => ({ category, amount: total / g.days })),
  }))
}

// ── Category breakdown ─────────────────────────────────────────────────────

/** Per category (largest first): the month's total for each label in it. */
export function categoryBreakdown(transactions: Transaction[], card: DashboardCard, month: Date) {
  const relevant = filterTransactions(transactions, monthInterval(month), { direction: categoryDirection(card.config) })
  const byCategory: Record<string, Record<string, number>> = {}
  relevant.forEach(t => countedCategories(t, card.config).forEach(c => {
    byCategory[c] ??= {}
    byCategory[c][t.label] = (byCategory[c][t.label] ?? 0) + t.amount
  }))
  return Object.entries(byCategory)
    .map(([category, labels]) => ({
      label: category,
      bars: Object.entries(labels).sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ name, amount })),
      total: Object.values(labels).reduce((s, v) => s + v, 0),
    }))
    .sort((a, b) => b.total - a.total)
}
