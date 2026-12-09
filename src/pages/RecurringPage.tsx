import { useMemo, useState } from 'react'
import { Pause, Pencil, Play, Plus, Repeat, Trash2 } from 'lucide-react'
import { useRecurring } from '@/hooks/useRecurring'
import { useSettings } from '@/hooks/useSettings'
import { useTransactions } from '@/hooks/useTransactions'
import { useAccounts } from '@/hooks/useAccounts'
import { AccountSelect } from '@/components/accounts/AccountDialogs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CategoryChips } from '@/components/ui/category-chips'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type RecurringInput } from '@/lib/api'
import { describeSchedule, occurrencesBetween, upcoming } from '@/lib/recurring'
import { recurringInput, describeIssues } from '@/lib/schemas'
import { errorMessage, notify } from '@/lib/toast'
import { categoryColor, cn, formatCurrency, formatDate, isoToday, latestByLabel, suggestCategories } from '@/lib/utils'
import type { Account, RecurringFrequency, RecurringRule } from '@/types'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Roughly what a rule adds up to per month, to compare rules of different frequencies. */
function monthlyEquivalent(r: RecurringRule): number {
  const perYear = r.frequency === 'weekly' ? 52 / r.interval : r.frequency === 'monthly' ? 12 / r.interval : 1 / r.interval
  return (r.amount * perYear) / 12
}

export default function RecurringPage() {
  const { rules, loading, create, update, remove } = useRecurring()
  const { settings } = useSettings()
  const { transactions, reload: reloadTransactions } = useTransactions()
  const { accounts } = useAccounts()
  const [editing, setEditing] = useState<RecurringRule | 'new' | null>(null)
  const money = (n: number) => formatCurrency(n, settings.currency)
  const today = isoToday()
  const knownLabels = useMemo(() => [...latestByLabel(transactions, t => t.date).values()].map(t => t.label), [transactions])
  const knownCategories = useMemo(() => suggestCategories(transactions), [transactions])

  const { active, stopped } = useMemo(() => {
    const withNext = rules
      .map(r => ({ rule: r, next: upcoming(r) }))
      .sort((a, b) => (a.next ?? '9999').localeCompare(b.next ?? '9999') || a.rule.label.localeCompare(b.rule.label))
    return { active: withNext.filter(x => x.next), stopped: withNext.filter(x => !x.next) }
  }, [rules])

  const perMonth = useMemo(() => {
    let net = 0
    active.forEach(({ rule }) => { net += (rule.type === 'income' ? 1 : -1) * monthlyEquivalent(rule) })
    return net
  }, [active])

  async function save(input: RecurringInput) {
    // A cleared end date or account is sent as '': left out, the server would keep the old one
    const created = editing && editing !== 'new'
      ? await update(editing.id, { ...input, endDate: input.endDate ?? '', accountId: input.accountId ?? '' })
      : await create(input)
    setEditing(null)
    if (created) {
      reloadTransactions()
      notify({ title: `Added ${plural(created, 'transaction')} that ${created === 1 ? 'was' : 'were'} already due.` })
    }
  }

  async function togglePause(rule: RecurringRule) {
    try {
      const created = await update(rule.id, { paused: !rule.paused })
      if (created) notify({ title: `Resumed. Added ${plural(created, 'transaction')} missed while paused.` })
    } catch (e) {
      notify({ title: `Couldn't update “${rule.label}”: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  const row = ({ rule, next }: { rule: RecurringRule; next: string | null }) => (
    <div key={rule.id} className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3', !next && 'opacity-60')}>
      <div className="flex-1 min-w-48">
        <div className="text-sm font-medium text-text-primary">{rule.label}</div>
        <div className="text-xs text-text-muted">{describeSchedule(rule)}</div>
      </div>
      <div className="flex flex-wrap gap-1 w-40">
        {rule.categories.slice(0, 2).map(c => (
          <span key={c} className="chip rounded px-1.5 py-0.5 text-2xs font-medium" style={{ '--chip': categoryColor(c) } as React.CSSProperties}>{c}</span>
        ))}
      </div>
      <div className="w-40 text-xs text-text-secondary">
        {rule.paused ? 'Paused'
          : next ? <>Next: <span className="text-text-primary">{formatDate(next)}</span></>
            : `Ended${rule.endDate ? ` ${formatDate(rule.endDate)}` : ''}`}
      </div>
      <div className={cn('w-28 text-right font-mono tabular-nums text-sm', rule.type === 'income' ? 'text-income' : 'text-expense')}>
        {rule.type === 'income' ? '+' : '-'}{money(rule.amount)}
      </div>
      <div className="flex items-center gap-0.5">
        {(next || rule.paused) && (
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => togglePause(rule)}
            aria-label={rule.paused ? `Resume ${rule.label}` : `Pause ${rule.label}`} title={rule.paused ? 'Resume' : 'Pause'}>
            {rule.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditing(rule)} aria-label={`Edit ${rule.label}`} title="Edit">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => remove(rule)} aria-label={`Delete ${rule.label}`} title="Delete">
          <Trash2 className="h-3.5 w-3.5 text-text-muted hover:text-danger" />
        </Button>
      </div>
    </div>
  )

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center gap-3 px-4 sm:px-6 py-4 border-b border-border">
        <div className="flex-1">
          <h1 className="text-sm font-semibold text-text-primary">Recurring</h1>
          <p className="text-xs text-text-muted mt-0.5">Added to your transactions automatically on their date</p>
        </div>
        {active.length > 0 && (
          <span className="text-xs text-text-muted tabular-nums" title="Weekly and yearly rules converted to a monthly amount">
            About <span className={perMonth >= 0 ? 'text-income' : 'text-expense'}>{perMonth >= 0 ? '+' : '−'}{money(Math.abs(perMonth))}</span> a month
          </span>
        )}
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus className="h-3.5 w-3.5" />
          New
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        {loading ? (
          <p className="text-sm text-text-muted">Loading…</p>
        ) : rules.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <Repeat className="h-6 w-6 text-text-muted" />
            <p className="text-sm text-text-primary">No recurring transactions yet</p>
            <p className="text-xs text-text-muted max-w-sm">
              Rent, salary, subscriptions: set them up once and they're added on their date. When the same payment
              shows up in a bank CSV import, it's flagged as a duplicate, so nothing is counted twice.
            </p>
            <Button variant="outline" size="sm" onClick={() => setEditing('new')}>
              <Plus className="h-3.5 w-3.5" />
              Add one
            </Button>
          </div>
        ) : (
          <>
            {active.length > 0 && (
              <section className="rounded-md border border-border divide-y divide-border bg-surface">{active.map(row)}</section>
            )}
            {stopped.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Paused or ended</h2>
                <div className="rounded-md border border-border divide-y divide-border bg-surface">{stopped.map(row)}</div>
              </section>
            )}
          </>
        )}
      </div>

      <RecurringDialog
        rule={editing === 'new' ? null : editing}
        open={editing !== null}
        onOpenChange={open => { if (!open) setEditing(null) }}
        labels={knownLabels}
        categories={knownCategories}
        accounts={accounts}
        today={today}
        onSave={save}
      />
    </div>
  )
}

const FREQUENCIES: { id: RecurringFrequency; unit: string }[] = [
  { id: 'weekly', unit: 'week' },
  { id: 'monthly', unit: 'month' },
  { id: 'yearly', unit: 'year' },
]

function emptyForm(today: string): RecurringInput {
  return { label: '', amount: 0, type: 'expense', categories: [], frequency: 'monthly', interval: 1, startDate: today }
}

function RecurringDialog({ rule, open, onOpenChange, labels, categories, accounts, today, onSave }: {
  rule: RecurringRule | null
  open: boolean
  onOpenChange: (open: boolean) => void
  labels: string[]
  categories: string[]
  accounts: Account[]
  today: string
  onSave: (input: RecurringInput) => Promise<void>
}) {
  const [form, setForm] = useState<RecurringInput>(() => emptyForm(today))
  const [amount, setAmount] = useState('')
  const [interval, setIntervalText] = useState('1')
  const [catInput, setCatInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)

  // Load the rule (or a blank form) each time the dialog opens
  const key = open ? rule?.id ?? 'new' : null
  if (key !== loadedFor) {
    setLoadedFor(key)
    if (open) {
      const { id: _id, lastCreated: _l, ...input } = rule ?? { ...emptyForm(today), id: '', lastCreated: undefined }
      setForm(input)
      setAmount(rule ? String(rule.amount) : '')
      setIntervalText(String(input.interval))
      setCatInput('')
      setError(null)
    }
  }

  const set = (patch: Partial<RecurringInput>) => setForm(f => ({ ...f, ...patch }))
  const candidate = { ...form, amount: Number(amount), interval: Number(interval), endDate: form.endDate || undefined }
  const valid = recurringInput.safeParse(candidate)

  // What saving will create straight away: occurrences already due that weren't created yet
  const dueNow = valid.success && !form.paused
    ? occurrencesBetween(valid.data, rule?.lastCreated ?? null, today).length
    : 0
  const next = valid.success ? upcoming({ ...valid.data, id: '', lastCreated: rule?.lastCreated }) : null

  function addCategory(raw: string) {
    const cat = categories.find(c => c.toLowerCase() === raw.trim().toLowerCase()) ?? raw.trim()
    if (cat && !form.categories.includes(cat)) set({ categories: [...form.categories, cat] })
    setCatInput('')
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!valid.success) return setError(describeIssues(valid.error, 1))
    setSaving(true)
    setError(null)
    try {
      await onSave(valid.data)
    } catch (err) {
      setError(errorMessage(err, 'Could not save'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{rule ? 'Edit recurring transaction' : 'New recurring transaction'}</DialogTitle>
        </DialogHeader>
        <form id="recurring-form" onSubmit={submit} className="space-y-4">
          <div className="flex rounded-md border border-border overflow-hidden" role="group" aria-label="Type">
            {(['expense', 'income'] as const).map(t => (
              <button
                key={t}
                type="button"
                aria-pressed={form.type === t}
                onClick={() => set({ type: t })}
                className={cn(
                  'flex-1 py-1.5 text-sm font-medium transition-colors capitalize',
                  form.type === t
                    ? t === 'income' ? 'bg-income/15 text-income' : 'bg-expense/15 text-expense'
                    : 'text-text-muted hover:text-text-secondary hover:bg-surface-overlay',
                )}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rec-label">Label</Label>
              <Input id="rec-label" list="rec-labels" value={form.label} onChange={e => set({ label: e.target.value })} required autoFocus />
              <datalist id="rec-labels">{labels.map(l => <option key={l} value={l} />)}</datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-amount">Amount</Label>
              <Input id="rec-amount" type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Repeats</Label>
            <div className="flex items-center gap-2">
              <span className="text-sm text-text-secondary">Every</span>
              <Input
                type="number"
                min="1"
                max="52"
                aria-label="Interval"
                className="w-16"
                value={interval}
                onChange={e => setIntervalText(e.target.value)}
              />
              <Select value={form.frequency} onValueChange={v => set({ frequency: v as RecurringFrequency })}>
                <SelectTrigger className="w-32" aria-label="Frequency"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FREQUENCIES.map(f => (
                    <SelectItem key={f.id} value={f.id}>{Number(interval) > 1 ? `${f.unit}s` : f.unit}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rec-start">{rule ? 'Counted from' : 'First date'}</Label>
              <Input id="rec-start" type="date" value={form.startDate} onChange={e => set({ startDate: e.target.value })} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-end">Last date <span className="text-text-muted font-normal">(optional)</span></Label>
              <Input id="rec-end" type="date" value={form.endDate ?? ''} min={form.startDate} onChange={e => set({ endDate: e.target.value || undefined })} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Categories</Label>
            {form.categories.length > 0 && <CategoryChips value={form.categories} onChange={c => set({ categories: c })} />}
            <Input
              placeholder="Add category…"
              list="rec-categories"
              value={catInput}
              onChange={e => setCatInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCategory(catInput) } }}
              onBlur={() => catInput.trim() && addCategory(catInput)}
            />
            <datalist id="rec-categories">{categories.filter(c => !form.categories.includes(c)).map(c => <option key={c} value={c} />)}</datalist>
          </div>

          {accounts.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="rec-account">Account</Label>
              <AccountSelect
                id="rec-account"
                label="Account"
                // An archived account stays listed for a rule already in it
                accounts={accounts.filter(a => !a.archived || a.id === form.accountId)}
                value={form.accountId ?? ''}
                onChange={v => set({ accountId: v || undefined })}
                none="No account"
                className="w-full"
              />
            </div>
          )}

          <div className="rounded-md bg-surface-overlay/60 px-3 py-2 text-xs text-text-secondary space-y-1" aria-live="polite">
            {valid.success ? (
              <>
                <p>{describeSchedule(valid.data)}{valid.data.endDate ? `, until ${formatDate(valid.data.endDate)}` : ''}.</p>
                {dueNow > 0 ? (
                  <p className="text-warning">
                    {plural(dueNow, 'transaction')} already due will be added when you save
                    {dueNow > 1 ? `, from ${formatDate(occurrencesBetween(valid.data, rule?.lastCreated ?? null, today)[0])}` : ''}.
                  </p>
                ) : next ? (
                  <p>Next one: {formatDate(next)}.</p>
                ) : (
                  <p>No more occurrences after the last date.</p>
                )}
                {rule && <p className="text-text-muted">Changes apply to future occurrences; transactions already added stay as they are.</p>}
              </>
            ) : (
              <p className="text-text-muted">Fill in a label, an amount above zero and a first date to see the schedule.</p>
            )}
          </div>

          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="recurring-form" disabled={saving}>
            {saving ? 'Saving…' : rule ? 'Save changes' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
