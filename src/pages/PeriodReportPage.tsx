import { useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, List } from 'lucide-react'
import { usePeriods } from '@/hooks/usePeriods'
import { useTransactions } from '@/hooks/useTransactions'
import { useBudgets } from '@/hooks/useBudgets'
import { useSettings } from '@/hooks/useSettings'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { periodReport } from '@/lib/periodReport'
import { filtersToParams, NO_FILTERS } from '@/lib/transactionFilters'
import { categoryColor, cn, formatCurrency, formatDate, formatDateShort, isoToday } from '@/lib/utils'
import { useTheme } from '@/hooks/useTheme'
import type { Period } from '@/types'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "+12%" / "−8%"; null when there's nothing to compare with. */
function change(now: number, before: number | null): { text: string; up: boolean } | null {
  if (before === null || before === 0 || now === before) return null
  const pct = ((now - before) / before) * 100
  return { text: `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(0)}%`, up: pct > 0 }
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: 'income' | 'expense' }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4 min-w-0">
      <div className="text-xs text-text-muted">{label}</div>
      <div className={cn('mt-1 text-xl font-semibold tabular-nums truncate', tone === 'income' ? 'text-income' : tone === 'expense' ? 'text-expense' : 'text-text-primary')}>
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-text-muted">{sub}</div>}
    </div>
  )
}

/** Spending going up is bad news, so it's shown in the expense colour. */
function Change({ now, before }: { now: number; before: number | null }) {
  const c = change(now, before)
  if (!c) return null
  return <span className={c.up ? 'text-expense' : 'text-income'}>{c.text}</span>
}

const LINK_BUTTON = 'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-accent'

const dates = (p: Period) => `${formatDate(p.startDate)} – ${formatDate(p.endDate)}`

export default function PeriodReportPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { periods, loading } = usePeriods()
  const { transactions } = useTransactions()
  const { budgets } = useBudgets()
  const { settings } = useSettings()
  const { resolved: theme } = useTheme()
  const money = (n: number) => formatCurrency(n, settings.currency)
  const today = isoToday()

  const period = periods.find(p => p.id === id)
  const report = useMemo(
    () => (period ? periodReport(transactions, periods, budgets, period, new Date()) : null),
    // today: a period under way moves on at midnight
    [transactions, periods, budgets, period, today],
  )

  const allPeriods = useMemo(
    () => [...periods].sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [periods],
  )

  if (!period || !report) {
    return (
      <div className="p-6 text-sm text-text-muted">
        {loading ? 'Loading…' : <>This period doesn't exist any more. <Link className="text-accent underline" to="/calendar">Back to the calendar</Link></>}
      </div>
    )
  }

  const { current, previous, siblings } = report
  const index = siblings.findIndex(p => p.id === period.id)
  const prevSibling = siblings[index - 1]
  const nextSibling = siblings[index + 1]
  const status = current.elapsedDays === 0 ? 'Not started yet'
    : current.elapsedDays < current.days ? `Day ${current.elapsedDays} of ${current.days}`
      : plural(current.days, 'day')
  const maxCategory = Math.max(...report.categories.map(c => Math.max(c.perDay, c.previousPerDay ?? 0)), 0)
  const txLink = `/transactions?${filtersToParams({ ...NO_FILTERS, from: period.startDate, to: period.endDate })}`

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 sm:px-6 py-4 border-b border-border flex flex-wrap items-center gap-3">
        <Link to="/calendar" aria-label="Back to the calendar" className={cn(LINK_BUTTON, 'h-8 w-8 text-text-secondary hover:bg-surface-overlay hover:text-text-primary')}>
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="flex-1 min-w-48">
          <h1 className="text-sm font-semibold text-text-primary flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: period.color }} aria-hidden />
            {period.label}
          </h1>
          <p className="text-xs text-text-muted mt-0.5">{dates(period)} · {status}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost" size="icon" disabled={!prevSibling}
            onClick={() => prevSibling && navigate(`/periods/${prevSibling.id}`)}
            aria-label={`Previous “${period.label}” period`} title="Previous period with this name"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Select value={period.id} onValueChange={v => navigate(`/periods/${v}`)}>
            <SelectTrigger className="w-52" aria-label="Period"><SelectValue /></SelectTrigger>
            <SelectContent>
              {allPeriods.map(p => (
                <SelectItem key={p.id} value={p.id}>{p.label} · {formatDate(p.startDate)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="ghost" size="icon" disabled={!nextSibling}
            onClick={() => nextSibling && navigate(`/periods/${nextSibling.id}`)}
            aria-label={`Next “${period.label}” period`} title="Next period with this name"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <Link to={txLink} className={cn(LINK_BUTTON, 'h-7 px-2.5 text-xs border border-border text-text-secondary hover:border-border-strong hover:text-text-primary')}>
          <List className="h-3.5 w-3.5" />Transactions
        </Link>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 max-w-4xl w-full">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Spent" value={money(current.expense)} tone="expense"
            sub={previous ? <>Last time: {money(previous.expense)} over {plural(previous.days, 'day')}</> : 'First period with this name'} />
          <Stat label="Per day" value={money(current.perDay)}
            sub={previous ? <>vs {money(previous.perDay)} <Change now={current.perDay} before={previous.perDay} /></> : current.elapsedDays < current.days && current.elapsedDays > 0 ? 'So far' : undefined} />
          <Stat label="Income" value={money(current.income)} tone="income" />
          <Stat label="Net" value={money(current.income - current.expense)}
            tone={current.income - current.expense >= 0 ? 'income' : 'expense'} />
        </div>

        <section className="space-y-3" aria-labelledby="report-categories">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="report-categories" className="text-xs font-semibold text-text-muted uppercase tracking-wider">Spending by category, per day</h2>
            {previous && (
              <span className="text-2xs text-text-muted flex items-center gap-3">
                <span className="flex items-center gap-1"><span className="h-1.5 w-3 rounded-sm bg-accent" aria-hidden />This period</span>
                <span className="flex items-center gap-1"><span className="h-1.5 w-3 rounded-sm bg-border-strong" aria-hidden />{formatDate(previous.period.startDate)}</span>
              </span>
            )}
          </div>
          {report.categories.length === 0 ? (
            <p className="text-sm text-text-muted">No spending in this period{current.elapsedDays === 0 ? ' yet' : ''}.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sr-only">
                <tr><th>Category</th><th>Per day</th><th>Total</th><th>Change</th></tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {report.categories.map(c => (
                  <tr key={c.category}>
                    <th scope="row" className="py-2 pr-3 text-left font-normal text-text-primary w-24 max-w-24 sm:w-36 sm:max-w-36 truncate">{c.category}</th>
                    <td className="py-2 pr-3 w-full">
                      <div className="space-y-1" aria-hidden>
                        <div className="h-2 rounded-sm" style={{ width: `${maxCategory ? (c.perDay / maxCategory) * 100 : 0}%`, backgroundColor: categoryColor(c.category, theme) }} />
                        {c.previousPerDay !== null && (
                          <div className="h-1 rounded-sm bg-border-strong" style={{ width: `${maxCategory ? (c.previousPerDay / maxCategory) * 100 : 0}%` }} />
                        )}
                      </div>
                      <span className="sr-only">
                        {money(c.perDay)} per day{c.previousPerDay !== null ? `, ${money(c.previousPerDay)} last time` : ''}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">
                      <div className="text-text-primary">{money(c.amount)}</div>
                      <div className="text-2xs text-text-muted">{money(c.perDay)}/day</div>
                    </td>
                    <td className="py-2 text-right tabular-nums text-xs w-14">
                      {c.previousPerDay === null ? null
                        : c.previousPerDay === 0 ? <span className="text-text-muted">new</span>
                          : <Change now={c.perDay} before={c.previousPerDay} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {report.budgets.length > 0 && (
          <section className="space-y-3" aria-labelledby="report-budgets">
            <h2 id="report-budgets" className="text-xs font-semibold text-text-muted uppercase tracking-wider">Budgets</h2>
            <ul className="space-y-2">
              {report.budgets.map(b => {
                const left = b.available - b.spent
                const pct = b.available > 0 ? Math.min(100, (b.spent / b.available) * 100) : 100
                return (
                  <li key={b.budget.id} className="rounded-md border border-border bg-surface p-3 space-y-2">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="text-text-primary">{b.budget.category}</span>
                      <span className="tabular-nums text-text-secondary">
                        {money(b.spent)} of {money(b.available)}
                      </span>
                    </div>
                    <div
                      className="h-1.5 rounded-full bg-surface-overlay overflow-hidden"
                      role="progressbar" aria-label={`${b.budget.category} budget used`}
                      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}
                    >
                      <div className={cn('h-full rounded-full', left < 0 ? 'bg-expense' : 'bg-income')} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-2xs text-text-muted">
                      <span className={left < 0 ? 'text-danger' : 'text-success'}>
                        {left < 0 ? `${money(-left)} over` : `${money(left)} left`}
                      </span>
                      {b.carried > 0 && <> · {money(b.carried)} overspent in the previous “{period.label}” taken off a {money(b.amount)} budget</>}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {report.largest.length > 0 && (
          <section className="space-y-3" aria-labelledby="report-largest">
            <h2 id="report-largest" className="text-xs font-semibold text-text-muted uppercase tracking-wider">Largest expenses</h2>
            <ul className="rounded-md border border-border divide-y divide-border">
              {report.largest.map(t => (
                <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="text-xs text-text-muted w-16 shrink-0">{formatDateShort(t.date)}</span>
                  <span className="flex-1 truncate text-text-primary">{t.label}</span>
                  <span className="tabular-nums text-expense">-{money(t.amount)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
