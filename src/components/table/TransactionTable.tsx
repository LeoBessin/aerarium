import { useState, useMemo, useEffect } from 'react'
import {
  Plus, Trash2, ArrowUpDown, ArrowUp, ArrowDown, Search, FileUp, Download, Tags, X, Star, Repeat,
} from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTransactions } from '@/hooks/useTransactions'
import { useSettings } from '@/hooks/useSettings'
import { TransactionSheet } from './TransactionSheet'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatCurrency, formatDate, formatDateShort, categoryColor, cn, isoToday, suggestCategories } from '@/lib/utils'
import { UNCATEGORISED } from '@/lib/metrics'
import {
  DATE_PRESETS, NO_FILTERS, applyFilters, filtersFromParams, filtersToParams, isFiltered,
  matchingPreset, presetRange, toCsv, totals, type DatePreset, type TxFilters,
} from '@/lib/transactionFilters'
import { api } from '@/lib/api'
import { notify } from '@/lib/toast'
import { describeSchedule, upcoming } from '@/lib/recurring'
import type { Transaction } from '@/types'

type SortKey = 'date' | 'label' | 'amount' | 'type'
type SortDir = 'asc' | 'desc'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'label', label: 'Label' },
  { key: 'amount', label: 'Amount' },
  { key: 'type', label: 'Type' },
  { key: 'date', label: 'Date' },
]

export function TransactionTable() {
  const { transactions, loading, error, reload, create, update, remove } = useTransactions()
  const { settings } = useSettings()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  // A custom range shows date inputs even before both dates are picked
  const [customRange, setCustomRange] = useState(false)

  // Filters live in the URL: a filtered view can be bookmarked, shared or linked to
  const filters = useMemo(() => filtersFromParams(params), [params])
  const setFilters = (patch: Partial<TxFilters>) =>
    setParams(filtersToParams({ ...filters, ...patch }), { replace: true })

  const today = isoToday()
  const preset = matchingPreset(filters.from, filters.to, new Date())
  const showDateInputs = customRange || (!preset && !!(filters.from || filters.to))

  const allCategories = useMemo(() => {
    const list = suggestCategories(transactions)
    return transactions.some(t => !t.categories.length) ? [...list, UNCATEGORISED] : list
  }, [transactions])

  const filtered = useMemo(() => {
    const list = applyFilters(transactions, filters)
    list.sort((a, b) => {
      let cmp = 0
      if (sortKey === 'date') cmp = a.date.localeCompare(b.date)
      else if (sortKey === 'label') cmp = a.label.localeCompare(b.label)
      else if (sortKey === 'amount') cmp = a.amount - b.amount
      else if (sortKey === 'type') cmp = a.type.localeCompare(b.type)
      return sortDir === 'asc' ? cmp : -cmp
    })
    return list
  }, [transactions, filters, sortKey, sortDir])

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDir('desc') }
  }

  // The selection only ever holds rows you can see: otherwise narrowing the
  // search after ticking rows would leave "Delete N" pointing at hidden ones.
  useEffect(() => {
    setSelected(prev => {
      if (!prev.size) return prev
      const visible = new Set(filtered.map(t => t.id))
      const next = [...prev].filter(id => visible.has(id))
      return next.length === prev.size ? prev : new Set(next)
    })
  }, [filtered])

  const allChecked: boolean | 'indeterminate' =
    selected.size === 0 ? false : selected.size === filtered.length ? true : 'indeterminate'

  function toggleAll() {
    if (selected.size) setSelected(new Set())
    else setSelected(new Set(filtered.map(t => t.id)))
  }

  function toggleOne(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  function handleBulkDelete() {
    remove(transactions.filter(t => selected.has(t.id)))
    setSelected(new Set())
  }

  function choosePreset(value: string) {
    if (value === 'custom') {
      setCustomRange(true)
      return
    }
    setCustomRange(false)
    setFilters(presetRange(value as DatePreset, new Date()))
  }

  function toggleCategory(cat: string) {
    const has = filters.categories.includes(cat)
    setFilters({ categories: has ? filters.categories.filter(c => c !== cat) : [...filters.categories, cat] })
  }

  function exportCsv() {
    const blob = new Blob([toCsv(filtered)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = isFiltered(filters) ? `aerarium-transactions-filtered-${today}.csv` : `aerarium-transactions-${today}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  // Totals of the selection when there is one, otherwise of every row shown
  const selectedRows = useMemo(() => filtered.filter(t => selected.has(t.id)), [filtered, selected])
  const sums = useMemo(() => totals(selected.size ? selectedRows : filtered), [filtered, selectedRows, selected.size])

  if (loading) return (
    <div className="flex items-center justify-center h-64 text-text-muted text-sm">Loading…</div>
  )

  // Without this, a failed load looked exactly like having no transactions
  if (error) return (
    <div className="flex flex-col items-center justify-center h-64 gap-3 text-sm">
      <p className="text-danger">Couldn't load transactions: {error}</p>
      <Button variant="outline" size="sm" onClick={reload}>Try again</Button>
    </div>
  )

  const money = (n: number) => formatCurrency(n, settings.currency)

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-6 py-3 border-b border-border">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-muted" />
          <Input
            placeholder="Search label, category, amount…"
            title='Text matches labels and categories. A number matches that amount; ">100" or "<=20" compare.'
            aria-label="Search transactions"
            value={filters.q}
            onChange={e => setFilters({ q: e.target.value })}
            className="pl-8"
          />
        </div>

        {/* Type filter */}
        <div className="flex items-center gap-1 rounded-md border border-border p-0.5" role="group" aria-label="Type">
          {(['all', 'income', 'expense'] as const).map(t => (
            <button
              key={t}
              onClick={() => setFilters({ type: t })}
              aria-pressed={filters.type === t}
              className={cn(
                'px-2.5 py-1 rounded text-xs font-medium transition-colors capitalize',
                filters.type === t ? 'bg-surface-overlay text-text-primary' : 'text-text-muted hover:text-text-secondary',
              )}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Dates */}
        <Select value={showDateInputs ? 'custom' : preset ?? 'custom'} onValueChange={choosePreset}>
          <SelectTrigger className="w-36 h-8 text-xs" aria-label="Date range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DATE_PRESETS.map(p => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
            <SelectItem value="custom">Custom range…</SelectItem>
          </SelectContent>
        </Select>
        {showDateInputs && (
          <div className="flex items-center gap-1">
            <Input
              type="date"
              aria-label="From"
              className="h-8 w-36 text-xs"
              value={filters.from}
              max={filters.to || undefined}
              onChange={e => setFilters({ from: e.target.value })}
            />
            <span className="text-text-muted text-xs">–</span>
            <Input
              type="date"
              aria-label="To"
              className="h-8 w-36 text-xs"
              value={filters.to}
              min={filters.from || undefined}
              onChange={e => setFilters({ to: e.target.value })}
            />
          </div>
        )}

        {/* Categories */}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" aria-label="Filter by category">
              <Tags className="h-3.5 w-3.5" />
              {filters.categories.length ? `${filters.categories.length} categor${filters.categories.length === 1 ? 'y' : 'ies'}` : 'Categories'}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-56 p-1">
            <div className="max-h-72 overflow-y-auto">
              {allCategories.map(cat => (
                <label
                  key={cat}
                  className="flex items-center gap-2 px-2 py-1.5 rounded text-sm text-text-secondary hover:bg-surface-overlay cursor-pointer"
                >
                  <Checkbox checked={filters.categories.includes(cat)} onCheckedChange={() => toggleCategory(cat)} />
                  <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: categoryColor(cat) }} />
                  <span className="truncate">{cat}</span>
                </label>
              ))}
            </div>
            {filters.categories.length > 0 && (
              <button
                onClick={() => setFilters({ categories: [] })}
                className="w-full mt-1 px-2 py-1.5 rounded text-xs text-left text-text-muted hover:bg-surface-overlay hover:text-text-secondary border-t border-border"
              >
                Clear categories
              </button>
            )}
          </PopoverContent>
        </Popover>

        <div className="flex items-center gap-2 ml-auto">
          {selected.size > 0 && (
            <Button variant="danger" size="sm" onClick={handleBulkDelete}>
              <Trash2 className="h-3.5 w-3.5" />
              Delete {selected.size}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!filtered.length}
            title={isFiltered(filters) ? 'Export the transactions shown' : 'Export all transactions'}
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate('/transactions/import')}>
            <FileUp className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setSheetOpen(true) }}>
            <Plus className="h-3.5 w-3.5" />
            Add
          </Button>
        </div>
      </div>

      {/* Active filters */}
      {isFiltered(filters) && (
        <div className="flex flex-wrap items-center gap-1.5 px-6 py-2 border-b border-border text-xs">
          <span className="text-text-muted mr-1">Showing</span>
          {filters.q && <FilterChip onRemove={() => setFilters({ q: '' })}>“{filters.q}”</FilterChip>}
          {filters.type !== 'all' && <FilterChip onRemove={() => setFilters({ type: 'all' })}>{filters.type}</FilterChip>}
          {(filters.from || filters.to) && (
            <FilterChip onRemove={() => { setCustomRange(false); setFilters({ from: '', to: '' }) }}>
              {preset ? DATE_PRESETS.find(p => p.id === preset)!.label
                : filters.from && filters.to ? `${formatDateShort(filters.from)} – ${formatDate(filters.to)}`
                  : filters.from ? `From ${formatDate(filters.from)}` : `Until ${formatDate(filters.to)}`}
            </FilterChip>
          )}
          {filters.categories.map(c => (
            <FilterChip key={c} onRemove={() => toggleCategory(c)}>{c}</FilterChip>
          ))}
          <button
            onClick={() => { setCustomRange(false); setFilters(NO_FILTERS) }}
            className="ml-1 text-text-muted hover:text-text-primary underline-offset-2 hover:underline"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Table */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-sm border-collapse">
          <thead className="sticky top-0 bg-surface z-10">
            <tr className="border-b border-border">
              <th className="w-10 px-4 py-2.5 text-left">
                <Checkbox
                  checked={allChecked}
                  onCheckedChange={toggleAll}
                  aria-label={selected.size ? 'Clear selection' : 'Select all shown transactions'}
                />
              </th>
              {COLUMNS.map(col => (
                <th
                  key={col.key}
                  className="px-4 py-2.5 text-left text-xs font-medium text-text-muted"
                  aria-sort={sortKey === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  <button
                    onClick={() => toggleSort(col.key)}
                    className="inline-flex items-center gap-1 select-none hover:text-text-secondary transition-colors rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                  >
                    {col.label}
                    {sortKey !== col.key
                      ? <ArrowUpDown className="h-3 w-3 text-text-disabled" />
                      : sortDir === 'asc'
                        ? <ArrowUp className="h-3 w-3 text-accent" />
                        : <ArrowDown className="h-3 w-3 text-accent" />}
                  </button>
                </th>
              ))}
              <th className="px-4 py-2.5 text-left text-xs font-medium text-text-muted">Categories</th>
              <th className="w-12"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="text-center py-16 text-text-muted text-sm">
                  {transactions.length === 0 ? (
                    'No transactions yet. Add one, or import a CSV from your bank.'
                  ) : (
                    <>
                      No transactions match these filters.{' '}
                      <button
                        className="text-accent hover:underline"
                        onClick={() => { setCustomRange(false); setFilters(NO_FILTERS) }}
                      >
                        Clear filters
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ) : filtered.map(tx => (
              <tr
                key={tx.id}
                className="border-b border-border/50 hover:bg-surface-overlay/50 transition-colors group cursor-pointer"
                onClick={() => { setEditing(tx); setSheetOpen(true) }}
              >
                <td className="px-4 py-2.5" onClick={e => e.stopPropagation()}>
                  <Checkbox
                    checked={selected.has(tx.id)}
                    onCheckedChange={() => toggleOne(tx.id)}
                    aria-label={`Select ${tx.label}`}
                  />
                </td>
                <td className="px-4 py-2.5 font-medium text-text-primary">
                  <span className="inline-flex items-center gap-1.5">
                    {tx.label}
                    {tx.recurringId && (
                      <Repeat className="h-3 w-3 text-text-muted shrink-0" aria-label="Added by a recurring rule">
                        <title>Added by a recurring rule</title>
                      </Repeat>
                    )}
                  </span>
                </td>
                <td className="px-4 py-2.5 font-mono font-medium tabular-nums">
                  <span className={tx.type === 'income' ? 'text-income' : 'text-expense'}>
                    {tx.type === 'income' ? '+' : '-'}{money(tx.amount)}
                  </span>
                </td>
                <td className="px-4 py-2.5">
                  <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-2xs font-medium ${
                    tx.type === 'income'
                      ? 'bg-income/10 text-income'
                      : 'bg-expense/10 text-expense'
                  }`}>
                    {tx.type}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-text-secondary">{formatDate(tx.date)}</td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {tx.categories.map((cat, i) => (
                      // The first category is the main one: charts count the transaction there
                      <Badge key={cat} color={categoryColor(cat)} className={cn(i > 0 && 'opacity-60')}>
                        {i === 0 && tx.categories.length > 1 && <Star className="h-2.5 w-2.5 mr-0.5 fill-current" aria-label="Main category" />}
                        {cat}
                      </Badge>
                    ))}
                  </div>
                </td>
                <td className="px-2 py-2.5" onClick={e => e.stopPropagation()}>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => remove([tx])}
                    aria-label={`Delete ${tx.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-text-muted hover:text-danger" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-2.5 border-t border-border text-xs text-text-muted tabular-nums">
        <span>
          {selected.size > 0
            ? `${selected.size} of ${filtered.length} selected`
            : `${filtered.length} transaction${filtered.length !== 1 ? 's' : ''}${isFiltered(filters) ? ` of ${transactions.length}` : ''}`}
        </span>
        {sums.count > 0 && (
          <>
            <span>Income <span className="text-income font-medium">{money(sums.income)}</span></span>
            <span>Expenses <span className="text-expense font-medium">−{money(sums.expense)}</span></span>
            <span>
              Net{' '}
              <span className={cn('font-medium', sums.net >= 0 ? 'text-income' : 'text-expense')}>
                {sums.net > 0 ? '+' : ''}{money(sums.net)}
              </span>
            </span>
          </>
        )}
      </div>

      <TransactionSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        transaction={editing}
        allTransactions={transactions}
        currency={settings.currency}
        onSave={async (data, repeat) => {
          if (editing) await update(editing.id, data)
          else if (repeat) {
            // The rule creates this first occurrence itself when its date has come
            const { rule } = await api.recurring.create({ ...data, frequency: repeat, interval: 1, startDate: data.date })
            await reload()
            const next = upcoming(rule)
            notify({ title: `${describeSchedule(rule)}.${next ? ` Next: ${formatDate(next)}.` : ''}` })
          } else await create(data)
          setSheetOpen(false)
        }}
      />
    </div>
  )
}

function FilterChip({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-overlay pl-2 pr-1 py-0.5 text-text-secondary">
      {children}
      <button onClick={onRemove} className="rounded-full p-0.5 hover:bg-surface-raised hover:text-text-primary" aria-label="Remove filter">
        <X className="h-3 w-3" />
      </button>
    </span>
  )
}
