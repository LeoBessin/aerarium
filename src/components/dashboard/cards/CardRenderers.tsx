import { useMemo, useState } from 'react'
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid
} from 'recharts'
import { TrendingUp, TrendingDown } from 'lucide-react'
import type { DashboardCard, Transaction, Budget, Period } from '@/types'
import { formatCurrency, categoryColor, isoToday } from '@/lib/utils'
import { useTheme } from '@/hooks/useTheme'
import { chartColors, type ChartColors } from '@/lib/theme'
import {
  avgDailyPerPeriod, budgetVsActual, categoryBreakdown, dailyBreakdown, netCard,
  topCategories, topCategoryPerPeriod, totalCard,
} from '@/lib/metrics'

// The numbers come from lib/metrics; these components only draw them.

export interface CardProps {
  card: DashboardCard
  transactions: Transaction[]
  budgets: Budget[]
  periods: Period[]
  currency: string
  /** The month to scope all cards to */
  month: Date
}

/**
 * Memoize a card's numbers on what they depend on. The month is compared by
 * value (a new Date each render would defeat the memo), and today's date is
 * included so "so far this month" figures move on at midnight.
 */
function useCardData<T>(compute: (now: Date) => T, deps: unknown[], month: Date): T {
  const today = isoToday()
  // `compute` is a new closure every render, so it's left out on purpose: the
  // caller lists what it reads in `deps`.
  return useMemo(() => compute(new Date()), [...deps, month.getTime(), today])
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

// ── Total Card ────────────────────────────────────────────────────────────────
export function TotalCard({ card, transactions, currency, month }: CardProps) {
  const { direction, total, trend } = useCardData(
    now => totalCard(transactions, card, month, now), [transactions, card], month,
  )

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
      {trend && (
        <div className={`flex items-center gap-1 text-xs font-medium ${trend.good ? 'text-income' : 'text-expense'}`}>
          {trend.pct > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
          {Math.abs(trend.pct).toFixed(1)}% vs {trend.label}
        </div>
      )}
    </div>
  )
}

// ── Net Balance Card ──────────────────────────────────────────────────────────
// Income minus expenses for the month, compared with the previous month
export function NetCard({ card, transactions, currency, month }: CardProps) {
  const cur = useCardData(now => netCard(transactions, card, month, now), [transactions, card], month)
  const { delta } = cur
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
        {delta && (
          <div className={`flex items-center gap-1 text-xs font-medium ${delta.amount > 0 ? 'text-income' : 'text-expense'}`}>
            {delta.amount > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
            {delta.amount > 0 ? '+' : '−'}{formatCurrency(Math.abs(delta.amount), currency)} vs {delta.label}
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
  const totals = useCardData(() => topCategories(transactions, card, month), [transactions, card], month)
  const data = totals.map(d => ({ ...d, color: categoryColor(d.name, theme) }))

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
  const data = useCardData(() => dailyBreakdown(transactions, card, month), [transactions, card], month)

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
  const result = useCardData(
    now => avgDailyPerPeriod(transactions, periods, card, month, now), [transactions, periods, card], month,
  )

  if (result.status === 'deleted') return (
    <div className="flex items-center justify-center h-full text-text-muted text-sm text-center px-4">
      The period this card was set to has been deleted
    </div>
  )
  const data = result.bars
  if (!data.length) return (
    <div className="flex items-center justify-center h-full text-text-muted text-sm">
      {result.pinnedLabel ? `No spending in “${result.pinnedLabel}” this month so far` : 'No periods this month'}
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
export function BudgetVsActualCard({ transactions, budgets, currency, month }: CardProps) {
  const c = chartColors(useTheme().resolved)
  const data = useCardData(() => budgetVsActual(transactions, budgets, month), [transactions, budgets], month)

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
  const tabs = useCardData(
    now => topCategoryPerPeriod(transactions, periods, card, month, now), [transactions, periods, card], month,
  )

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
  const tabs = useCardData(() => categoryBreakdown(transactions, card, month), [transactions, card], month)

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
