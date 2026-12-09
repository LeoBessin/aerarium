import { useMemo, useState } from 'react'
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid
} from 'recharts'
import { TrendingUp, TrendingDown } from 'lucide-react'
import type { DashboardCard, Transaction, Budget, Period } from '@/types'
import { formatCurrency, categoryColor, getDaysInRange } from '@/lib/utils'
import { useTheme } from '@/hooks/useTheme'
import { chartColors, type ChartColors } from '@/lib/theme'
import {
  parseISO, isWithinInterval, format, startOfMonth, endOfMonth, subMonths, eachDayOfInterval,
  addDays, endOfDay, getDaysInMonth, isSameMonth,
} from 'date-fns'

export interface CardProps {
  card: DashboardCard
  transactions: Transaction[]
  budgets: Budget[]
  periods: Period[]
  currency: string
  /** The month to scope all cards to */
  month: Date
}

const chartTick = (c: ChartColors) => ({ fontSize: 11, fill: c.axis })

function TooltipContent({ active, payload, label, currency }: {
  active?: boolean; payload?: { name: string; value: number }[]; label?: string; currency: string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-surface-raised border border-border rounded-md px-3 py-2 text-xs shadow-lg">
      <p className="text-text-muted mb-1">{label}</p>
      {payload.map((p, i) => (
        <p key={i} className="text-text-primary font-medium">
          {p.name && <span className="text-text-muted mr-1">{p.name}:</span>}
          {formatCurrency(p.value, currency)}
        </p>
      ))}
    </div>
  )
}

interface Interval { start: Date; end: Date }

/** Income counts up, expenses count down. */
const signed = (t: Transaction) => (t.type === 'income' ? t.amount : -t.amount)

/**
 * Category cards rank amounts of one kind: adding income and expenses together
 * would put a salary next to groceries as if they were the same thing. Cards
 * saved with 'both' before that option was removed read as expenses.
 */
function categoryDirection(card: DashboardCard): 'income' | 'expense' {
  return card.config.direction === 'income' ? 'income' : 'expense'
}

function filterToInterval(transactions: Transaction[], interval: Interval, card: DashboardCard) {
  let list = transactions.filter(t => isWithinInterval(parseISO(t.date), interval))

  if (card.config.direction && card.config.direction !== 'both') {
    list = list.filter(t => t.type === card.config.direction)
  }

  if (card.config.categories?.length) {
    list = list.filter(t => t.categories.some(c => card.config.categories!.includes(c)))
  }

  return list
}

function filterToMonth(transactions: Transaction[], month: Date, card: DashboardCard) {
  return filterToInterval(transactions, { start: startOfMonth(month), end: endOfMonth(month) }, card)
}

/**
 * What a month-over-month trend compares. For a past month: the whole month
 * against the whole month before. For the current month, which is only partly
 * over: the 1st to today against the 1st to the same day of the previous
 * month (capped at that month's length), so the 9th of December is compared
 * with 1–9 November rather than all of November.
 */
function trendWindows(month: Date) {
  const today = new Date()
  const start = startOfMonth(month)
  const prevStart = startOfMonth(subMonths(month, 1))
  const prevLabel = format(prevStart, 'MMM')
  if (!isSameMonth(month, today)) {
    return {
      current: { start, end: endOfMonth(month) },
      previous: { start: prevStart, end: endOfMonth(prevStart) },
      label: prevLabel,
    }
  }
  const day = Math.min(today.getDate(), getDaysInMonth(prevStart))
  return {
    current: { start, end: endOfDay(today) },
    previous: { start: prevStart, end: endOfDay(addDays(prevStart, day - 1)) },
    label: day === 1 ? `${prevLabel} 1` : `${prevLabel} 1–${day}`,
  }
}

/**
 * The part of a period that falls in the viewed month and has already happened,
 * with its length in days (both ends included). Null when none of it has: a
 * period later this month must not divide its spend by days still to come.
 */
function elapsedSlice(p: Period, mStart: Date, mEnd: Date): (Interval & { days: number }) | null {
  const pStart = parseISO(p.startDate)
  const pEnd = endOfDay(parseISO(p.endDate))
  const now = new Date()
  const start = pStart < mStart ? mStart : pStart
  const end = [pEnd, mEnd, endOfDay(now)].reduce((a, b) => (b < a ? b : a))
  if (start > end) return null
  const days = getDaysInRange(format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd'))
  return { start, end, days }
}

// ── Total Card ────────────────────────────────────────────────────────────────
export function TotalCard({ card, transactions, currency, month }: CardProps) {
  const direction = card.config.direction ?? 'expense'
  // 'both' is no longer offered by the builder; older cards that use it show the
  // net (income minus expenses), not the two added together.
  const sum = (list: Transaction[]) =>
    list.reduce((s, t) => s + (direction === 'both' ? signed(t) : t.amount), 0)

  const total = sum(filterToMonth(transactions, month, card))

  const windows = trendWindows(month)
  const current = sum(filterToInterval(transactions, windows.current, card))
  const previous = sum(filterToInterval(transactions, windows.previous, card))
  const showTrend = direction !== 'both' && previous > 0
  const trend = showTrend ? ((current - previous) / previous) * 100 : 0
  // More income is good news; more spending is not
  const good = direction === 'income' ? trend > 0 : trend < 0

  return (
    <div className="flex flex-col h-full justify-between p-1">
      <div>
        <p className="text-3xl font-bold text-text-primary tabular-nums">
          {formatCurrency(total, currency)}
        </p>
        <p className="text-xs text-text-muted mt-1 capitalize">
          {direction === 'both' ? 'Net flow' : `Total ${direction}`}
        </p>
      </div>
      {showTrend && trend !== 0 && (
        <div className={`flex items-center gap-1 text-xs font-medium ${good ? 'text-income' : 'text-expense'}`}>
          {trend > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
          {Math.abs(trend).toFixed(1)}% vs {windows.label}
        </div>
      )}
    </div>
  )
}

// ── Net Balance Card ──────────────────────────────────────────────────────────
// Income minus expenses for the month, compared with the previous month
export function NetCard({ card, transactions, currency, month }: CardProps) {
  const bothWays = { ...card, config: { ...card.config, direction: 'both' as const } }
  function totals(interval: Interval) {
    const list = filterToInterval(transactions, interval, bothWays)
    let income = 0, expense = 0
    list.forEach(t => { if (t.type === 'income') income += t.amount; else expense += t.amount })
    return { income, expense, net: income - expense, count: list.length }
  }

  const cur = totals({ start: startOfMonth(month), end: endOfMonth(month) })
  const windows = trendWindows(month)
  const curToDate = totals(windows.current)
  const prev = totals(windows.previous)
  const delta = curToDate.net - prev.net
  const positive = cur.net >= 0

  return (
    <div className="flex flex-col h-full justify-between p-1">
      <div>
        <p className={`text-3xl font-bold tabular-nums ${positive ? 'text-income' : 'text-expense'}`}>
          {positive && cur.net > 0 ? '+' : ''}{formatCurrency(cur.net, currency)}
        </p>
        <p className="text-xs text-text-muted mt-1">Net balance</p>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs tabular-nums">
          <span className="text-text-muted">Income</span>
          <span className="text-income font-medium">{formatCurrency(cur.income, currency)}</span>
        </div>
        <div className="flex items-center justify-between text-xs tabular-nums">
          <span className="text-text-muted">Expenses</span>
          <span className="text-expense font-medium">−{formatCurrency(cur.expense, currency)}</span>
        </div>
        {prev.count > 0 && delta !== 0 && (
          <div className={`flex items-center gap-1 text-xs font-medium ${delta > 0 ? 'text-income' : 'text-expense'}`}>
            {delta > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
            {delta > 0 ? '+' : '−'}{formatCurrency(Math.abs(delta), currency)} vs {windows.label}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Top Categories Card ───────────────────────────────────────────────────────
export function TopCategoriesCard({ card, transactions, currency, month }: CardProps) {
  const { resolved: theme } = useTheme()
  const c = chartColors(theme)
  const filtered = filterToMonth(
    transactions, month, { ...card, config: { ...card.config, direction: categoryDirection(card) } },
  )
  const topN = card.config.topN ?? 5

  const data = useMemo(() => {
    const map: Record<string, number> = {}
    filtered.forEach(t => {
      t.categories.forEach(c => {
        map[c] = (map[c] ?? 0) + t.amount
      })
    })
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, topN)
      .map(([name, value]) => ({ name, value, color: categoryColor(name, theme) }))
  }, [filtered, topN, theme])

  if (!data.length) return <div className="flex items-center justify-center h-full text-text-muted text-sm">No data</div>

  if (card.chartType === 'pie') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius="70%">
            {data.map((entry, i) => <Cell key={i} fill={entry.color} />)}
          </Pie>
          <Tooltip content={<TooltipContent currency={currency} />} />
        </PieChart>
      </ResponsiveContainer>
    )
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 8, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={c.grid} horizontal={false} />
        <XAxis type="number" tick={chartTick(c)} tickFormatter={v => formatCurrency(v, currency)} />
        <YAxis dataKey="name" type="category" tick={chartTick(c)} width={70} />
        <Tooltip content={<TooltipContent currency={currency} />} />
        <Bar dataKey="value" radius={[0, 3, 3, 0]}>
          {data.map((entry, i) => <Cell key={i} fill={entry.color} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

// ── Daily Breakdown Card ──────────────────────────────────────────────────────
// Cumulative running total per day within the selected month
export function DailyBreakdownCard({ card, transactions, currency, month }: CardProps) {
  const c = chartColors(useTheme().resolved)
  const mStart = startOfMonth(month)
  const mEnd = endOfMonth(month)

  const data = useMemo(() => {
    let list = transactions.filter(t =>
      isWithinInterval(parseISO(t.date), { start: mStart, end: mEnd })
    )
    if (card.config.direction && card.config.direction !== 'both') {
      list = list.filter(t => t.type === card.config.direction)
    }
    if (card.config.categories?.length) {
      list = list.filter(t => t.categories.some(c => card.config.categories!.includes(c)))
    }

    // Sum per day (income positive, expense negative)
    const byDay: Record<string, number> = {}
    list.forEach(t => {
      byDay[t.date] = (byDay[t.date] ?? 0) + signed(t)
    })

    // Build cumulative series
    let running = 0
    const days = eachDayOfInterval({ start: mStart, end: mEnd })
    const series = days.map(day => {
      const iso = format(day, 'yyyy-MM-dd')
      running += byDay[iso] ?? 0
      return { label: format(day, 'd'), value: running }
    })
    return { series, count: list.length }
  }, [transactions, card.config.direction, card.config.categories, mStart, mEnd])

  // A running balance that stays negative (spending before payday) is still data
  if (!data.count) return <div className="flex items-center justify-center h-full text-text-muted text-sm">No data this month</div>

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data.series} margin={{ left: 8, right: 4, top: 4, bottom: 4 }}>
        <defs>
          <linearGradient id="dailyGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={c.accent} stopOpacity={0.15} />
            <stop offset="95%" stopColor={c.accent} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={c.grid} vertical={false} />
        <XAxis dataKey="label" tick={chartTick(c)} interval={4} />
        <YAxis tick={chartTick(c)} tickFormatter={v => formatCurrency(v, currency)} width={70} />
        <Tooltip content={<TooltipContent currency={currency} />} />
        <Area
          type="monotone"
          dataKey="value"
          stroke={c.accent}
          strokeWidth={2}
          fill="url(#dailyGradient)"
          dot={false}
          activeDot={{ r: 4, fill: c.accent, stroke: c.surface, strokeWidth: 2 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

// ── Avg Daily Per Period Card ─────────────────────────────────────────────────
// Shows periods that overlap with the selected month
export function AvgDailyPerPeriodCard({ card, transactions, periods, currency, month }: CardProps) {
  const c = chartColors(useTheme().resolved)
  const mStart = startOfMonth(month)
  const mEnd = endOfMonth(month)

  const periodId = card.config.periodId
  const pinned = periodId ? periods.find(p => p.id === periodId) : undefined

  const data = useMemo(() => {
    // A card set to one period shows only that one; otherwise every period
    const candidates = periodId ? periods.filter(p => p.id === periodId) : periods

    // Group by label (merge same-named periods)
    const grouped: Record<string, { totalAmount: number; totalDays: number; color: string }> = {}

    candidates.forEach(p => {
      // Only the days of the period that are in this month and already over
      const slice = elapsedSlice(p, mStart, mEnd)
      if (!slice) return
      const total = transactions
        .filter(t =>
          (card.config.direction !== 'income' ? t.type === 'expense' : t.type === 'income') &&
          isWithinInterval(parseISO(t.date), slice)
        )
        .reduce((s, t) => s + t.amount, 0)

      if (!grouped[p.label]) {
        grouped[p.label] = { totalAmount: 0, totalDays: 0, color: p.color }
      }
      grouped[p.label].totalAmount += total
      grouped[p.label].totalDays += slice.days
    })

    return Object.entries(grouped)
      .map(([label, { totalAmount, totalDays, color }]) => ({
        label,
        value: totalAmount / totalDays,
        color,
      }))
      .filter(d => d.value > 0)
  }, [transactions, periods, periodId, card.config.direction, mStart, mEnd])

  if (periodId && !pinned) return (
    <div className="flex items-center justify-center h-full text-text-muted text-sm text-center px-4">
      The period this card was set to has been deleted
    </div>
  )
  if (!data.length) return (
    <div className="flex items-center justify-center h-full text-text-muted text-sm">
      {pinned ? `No spending in “${pinned.label}” this month so far` : 'No periods this month'}
    </div>
  )

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ left: 8, right: 8, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={c.grid} />
        <XAxis dataKey="label" tick={chartTick(c)} />
        <YAxis tick={chartTick(c)} tickFormatter={v => formatCurrency(v, currency)} width={70} />
        <Tooltip content={<TooltipContent currency={currency} />} />
        <Bar dataKey="value" radius={[3, 3, 0, 0]}>
          {data.map((entry, i) => <Cell key={i} fill={entry.color} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

// ── Budget vs Actual Card ─────────────────────────────────────────────────────
export function BudgetVsActualCard({ card, transactions, budgets, currency, month }: CardProps) {
  const { resolved: theme } = useTheme()
  const c = chartColors(theme)
  const monthStart = startOfMonth(month)
  const monthEnd = endOfMonth(month)

  const data = useMemo(() => {
    return budgets.map(b => {
      const actual = transactions
        .filter(t =>
          t.type === 'expense' &&
          t.categories.includes(b.category) &&
          isWithinInterval(parseISO(t.date), { start: monthStart, end: monthEnd })
        )
        .reduce((s, t) => s + t.amount, 0)
      return {
        label: b.category,
        Budget: b.amount,
        Actual: actual,
        color: categoryColor(b.category, theme),
      }
    })
  }, [budgets, transactions, monthStart, monthEnd, theme])

  if (!data.length) return <div className="flex items-center justify-center h-full text-text-muted text-sm">No budgets set</div>

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ left: 8, right: 8, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={c.grid} />
        <XAxis dataKey="label" tick={chartTick(c)} />
        <YAxis tick={chartTick(c)} tickFormatter={v => formatCurrency(v, currency)} width={70} />
        <Tooltip content={<TooltipContent currency={currency} />} />
        <Bar dataKey="Budget" fill={c.neutralBar} radius={[3, 3, 0, 0]} />
        <Bar dataKey="Actual" radius={[3, 3, 0, 0]}>
          {data.map((entry, i) => (
            <Cell key={i} fill={entry.Actual > entry.Budget ? c.expense : c.income} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

// ── Top Category per Period Card ──────────────────────────────────────────────
export function TopCategoryPerPeriodCard({ card, transactions, periods, currency, month }: CardProps) {
  const { resolved: theme } = useTheme()
  const c = chartColors(theme)
  const mStart = startOfMonth(month)
  const mEnd = endOfMonth(month)
  const direction = categoryDirection(card)

  const tabs = useMemo(() => {
    // Merge by label
    const grouped: Record<string, { catAmounts: Record<string, number>; days: number }> = {}
    const order: string[] = []

    periods.forEach(p => {
      // Only the days of the period that are in this month and already over
      const slice = elapsedSlice(p, mStart, mEnd)
      if (!slice) return

      const relevant = transactions.filter(t =>
        t.type === direction && isWithinInterval(parseISO(t.date), slice)
      )

      if (!grouped[p.label]) {
        grouped[p.label] = { catAmounts: {}, days: 0 }
        order.push(p.label)
      }
      grouped[p.label].days += slice.days
      relevant.forEach(t => {
        t.categories.forEach(c => {
          grouped[p.label].catAmounts[c] = (grouped[p.label].catAmounts[c] ?? 0) + t.amount
        })
      })
    })

    return order.map(label => ({
      label,
      bars: Object.entries(grouped[label].catAmounts)
        .sort((a, b) => b[1] - a[1])
        .map(([category, total]) => ({
          category,
          amount: grouped[label].days > 0 ? total / grouped[label].days : 0,
        })),
    }))
  }, [transactions, periods, direction, mStart, mEnd])

  const [activeIdx, setActiveIdx] = useState(0)
  const safeIdx = Math.min(activeIdx, tabs.length - 1)
  const active = tabs[safeIdx]

  if (!tabs.length) return (
    <div className="flex items-center justify-center h-full text-text-muted text-sm">No periods this month</div>
  )

  if (!active || !active.bars.length) return (
    <div className="flex flex-col h-full">
      <TabStrip tabs={tabs} activeIdx={safeIdx} onSelect={setActiveIdx} />
      <div className="flex-1 flex items-center justify-center text-text-muted text-sm">No transactions</div>
    </div>
  )

  const CustomTooltip = ({ active, payload }: { active?: boolean; payload?: { payload: { category: string; amount: number } }[] }) => {
    if (!active || !payload?.length) return null
    const d = payload[0].payload
    return (
      <div className="bg-surface-raised border border-border rounded-md px-3 py-2 text-xs shadow-lg">
        <p className="font-medium" style={{ color: categoryColor(d.category, theme) }}>{d.category}</p>
        <p className="text-text-primary">{formatCurrency(d.amount, currency)}<span className="text-text-muted">/day</span></p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full gap-2">
      <TabStrip tabs={tabs} activeIdx={safeIdx} onSelect={setActiveIdx} />
      <div className="flex-1 min-h-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={active.bars} margin={{ left: 8, right: 8, top: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={c.grid} vertical={false} />
            <XAxis dataKey="category" tick={chartTick(c)} />
            <YAxis tick={chartTick(c)} tickFormatter={v => `${formatCurrency(v, currency)}/d`} width={72} />
            <Tooltip content={<CustomTooltip />} />
            <Bar dataKey="amount" radius={[3, 3, 0, 0]}>
              {active.bars.map((entry, i) => (
                <Cell key={i} fill={categoryColor(entry.category, theme)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function TabStrip({ tabs, activeIdx, onSelect }: {
  tabs: { label: string }[]
  activeIdx: number
  onSelect: (i: number) => void
}) {
  return (
    <div className="flex gap-1 overflow-x-auto shrink-0 pb-0.5 scrollbar-none">
      {tabs.map((t, i) => (
        <button
          key={t.label}
          onClick={() => onSelect(i)}
          className={[
            'shrink-0 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap',
            i === activeIdx
              ? 'bg-accent/15 text-accent'
              : 'text-text-muted hover:text-text-secondary hover:bg-surface-overlay',
          ].join(' ')}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

// ── Category Breakdown Card ───────────────────────────────────────────────────
export function CategoryBreakdownCard({ card, transactions, currency, month }: CardProps) {
  const { resolved: theme } = useTheme()
  const c = chartColors(theme)
  const mStart = startOfMonth(month)
  const mEnd = endOfMonth(month)
  const direction = categoryDirection(card)

  const tabs = useMemo(() => {
    const relevant = transactions.filter(t =>
      t.type === direction && isWithinInterval(parseISO(t.date), { start: mStart, end: mEnd })
    )

    // category → label → total
    const catMap: Record<string, Record<string, number>> = {}

    relevant.forEach(t => {
      t.categories.forEach(c => {
        if (!catMap[c]) catMap[c] = {}
        catMap[c][t.label] = (catMap[c][t.label] ?? 0) + t.amount
      })
    })

    // Sort categories by their grand total desc
    return Object.entries(catMap)
      .map(([category, labelAmounts]) => ({
        label: category,
        bars: Object.entries(labelAmounts)
          .sort((a, b) => b[1] - a[1])
          .map(([name, amount]) => ({ name, amount })),
        total: Object.values(labelAmounts).reduce((s, v) => s + v, 0),
      }))
      .sort((a, b) => b.total - a.total)
  }, [transactions, direction, mStart, mEnd])

  const [activeIdx, setActiveIdx] = useState(0)
  const safeIdx = Math.min(activeIdx, tabs.length - 1)
  const active = tabs[safeIdx]

  if (!tabs.length) return (
    <div className="flex items-center justify-center h-full text-text-muted text-sm">No transactions this month</div>
  )

  const color = categoryColor(active.label, theme)

  const CustomTooltip = ({ active: a, payload }: { active?: boolean; payload?: { payload: { name: string; amount: number } }[] }) => {
    if (!a || !payload?.length) return null
    const d = payload[0].payload
    return (
      <div className="bg-surface-raised border border-border rounded-md px-3 py-2 text-xs shadow-lg">
        <p className="text-text-muted mb-1 truncate max-w-[160px]">{d.name}</p>
        <p className="font-medium" style={{ color }}>{formatCurrency(d.amount, currency)}</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full gap-2">
      <TabStrip tabs={tabs} activeIdx={safeIdx} onSelect={setActiveIdx} />
      <div className="flex-1 min-h-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={active.bars} margin={{ left: 8, right: 8, top: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={c.grid} vertical={false} />
            <XAxis dataKey="name" tick={chartTick(c)} />
            <YAxis tick={chartTick(c)} tickFormatter={v => formatCurrency(v, currency)} width={72} />
            <Tooltip content={<CustomTooltip />} />
            <Bar dataKey="amount" radius={[3, 3, 0, 0]} fill={color} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
