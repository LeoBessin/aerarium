/**
 * The numbers behind a period report: what a period (a trip, a pay cycle…)
 * cost, where the money went, and how it compares with the previous period
 * of the same name. Pure functions; `now` is passed in so tests can pin it.
 *
 * Periods have different lengths, so comparisons are made per day. A period
 * still under way is measured over the days that have passed.
 */
import { endOfDay, format, isWithinInterval, parseISO } from 'date-fns'
import type { Budget, Period, Transaction } from '@/types'
import { getDaysInRange } from '@/lib/utils'
import { budgetStatus, mainCategory, periodSpan, type BudgetStatus } from '@/lib/metrics'

export interface PeriodTotals {
  period: Period
  /** Days in the period. */
  days: number
  /** Days already over (all of them once the period has ended; 0 before it starts). */
  elapsedDays: number
  income: number
  expense: number
  /** Expenses per elapsed day; 0 before the period starts. */
  perDay: number
  /** Expenses by main category, largest first. */
  categories: { category: string; amount: number }[]
  transactions: Transaction[]
}

export interface CategoryComparison {
  category: string
  amount: number
  perDay: number
  /** Per day in the previous period; null when there is no previous period. */
  previousPerDay: number | null
}

export interface PeriodReport {
  current: PeriodTotals
  /** The latest period with the same name that started before this one. */
  previous: PeriodTotals | null
  categories: CategoryComparison[]
  /** Largest expenses first. */
  largest: Transaction[]
  /** Per-period budgets set for this period's name. */
  budgets: (BudgetStatus & { budget: Budget })[]
  /** Periods with the same name, oldest first, for moving between them. */
  siblings: Period[]
}

const iso = (d: Date) => format(d, 'yyyy-MM-dd')

export function periodTotals(transactions: Transaction[], period: Period, now: Date): PeriodTotals {
  const span = { start: parseISO(period.startDate), end: endOfDay(parseISO(period.endDate)) }
  const list = transactions.filter(t => isWithinInterval(parseISO(t.date), span))
  const today = iso(now)
  const lastDay = period.endDate < today ? period.endDate : today
  const elapsedDays = lastDay < period.startDate ? 0 : getDaysInRange(period.startDate, lastDay)

  let income = 0, expense = 0
  const byCategory = new Map<string, number>()
  for (const t of list) {
    if (t.type === 'income') { income += t.amount; continue }
    expense += t.amount
    const c = mainCategory(t)
    byCategory.set(c, (byCategory.get(c) ?? 0) + t.amount)
  }
  return {
    period,
    days: getDaysInRange(period.startDate, period.endDate),
    elapsedDays,
    income,
    expense,
    perDay: elapsedDays ? expense / elapsedDays : 0,
    categories: [...byCategory].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    transactions: list,
  }
}

export function periodReport(
  transactions: Transaction[], periods: Period[], budgets: Budget[], period: Period, now: Date,
): PeriodReport {
  const siblings = periods
    .filter(p => p.label === period.label)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))
  const before = siblings.filter(p => p.startDate < period.startDate)
  const current = periodTotals(transactions, period, now)
  const previous = before.length ? periodTotals(transactions, before[before.length - 1], now) : null

  const prevPerDay = new Map(previous?.categories.map(c => [c.category, c.amount / (previous.elapsedDays || 1)]))
  const categories: CategoryComparison[] = current.categories.map(c => ({
    category: c.category,
    amount: c.amount,
    perDay: current.elapsedDays ? c.amount / current.elapsedDays : 0,
    previousPerDay: previous ? prevPerDay.get(c.category) ?? 0 : null,
  }))
  // Categories spent on last time but not this time, so a drop to zero shows too
  if (previous) {
    for (const c of previous.categories) {
      if (!categories.some(x => x.category === c.category)) {
        categories.push({ category: c.category, amount: 0, perDay: 0, previousPerDay: prevPerDay.get(c.category) ?? 0 })
      }
    }
  }

  return {
    current,
    previous,
    categories,
    largest: current.transactions
      .filter(t => t.type === 'expense')
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5),
    budgets: budgets
      .filter(b => b.periodLabel === period.label)
      .map(b => ({ budget: b, ...budgetStatus(transactions, periods, b, periodSpan(period)) })),
    siblings,
  }
}
