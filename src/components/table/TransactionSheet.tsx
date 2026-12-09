import { useState, useEffect, useMemo, useRef } from 'react'
import { X, Plus, ArrowRightLeft } from 'lucide-react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CategoryChips } from '@/components/ui/category-chips'
import { AccountSelect } from '@/components/accounts/AccountDialogs'
import { cn, isoToday, formatCurrency, latestByLabel, suggestCategories } from '@/lib/utils'
import { roundCents } from '@/lib/money'
import type { Account, RecurringFrequency, Transaction } from '@/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  transaction: Transaction | null
  allTransactions: Transaction[]
  currency: string
  /** Accounts offered (not archived). */
  accounts: Account[]
  /** Every account, to show an archived one the transaction is already in. */
  allAccounts: Account[]
  /** Preselected for a new transaction. */
  defaultAccountId?: string
  /** Offered for an existing transaction when there are accounts to transfer between. */
  onMakeTransfer?: () => void
  /** `repeat`: also repeat it on this schedule from its date (new transactions only). */
  onSave: (data: Omit<Transaction, 'id'>, repeat?: RecurringFrequency) => Promise<void>
}

export function TransactionSheet({
  open, onOpenChange, transaction, allTransactions, currency, accounts, allAccounts, defaultAccountId, onMakeTransfer, onSave,
}: Props) {
  const [label, setLabel] = useState('')
  const [amount, setAmount] = useState('')
  const [type, setType] = useState<'income' | 'expense'>('expense')
  const [date, setDate] = useState(isoToday())
  const [categories, setCategories] = useState<string[]>([])
  const [catInput, setCatInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [repeat, setRepeat] = useState<RecurringFrequency | 'never'>('never')
  const [accountId, setAccountId] = useState('')
  const [error, setError] = useState<string | null>(null)

  const suggestedCategories = useMemo(() => suggestCategories(allTransactions), [allTransactions])

  // Label autocomplete: newest transaction per label, filtered by current input
  const [labelFocused, setLabelFocused] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const labelRef = useRef<HTMLDivElement>(null)
  // The type toggle has no "empty" state, so track whether the user set it by hand
  const typeTouched = useRef(false)

  const byLabel = useMemo(
    () => latestByLabel(allTransactions, t => t.date),
    [allTransactions]
  )

  const labelSuggestions = useMemo(() => {
    if (!label.trim()) return []
    const q = label.trim().toLowerCase()
    return [...byLabel.values()]
      .filter(t => {
        const l = t.label.toLowerCase()
        return l.includes(q) && l !== q
      })
      .slice(0, 8)
  }, [label, byLabel])

  useEffect(() => {
    if (transaction) {
      setLabel(transaction.label)
      setAmount(String(transaction.amount))
      setType(transaction.type)
      setDate(transaction.date)
      setCategories(transaction.categories)
      setAccountId(transaction.accountId ?? '')
    } else {
      setLabel(''); setAmount(''); setType('expense'); setDate(isoToday()); setCategories([])
      setAccountId(defaultAccountId ?? '')
    }
    setCatInput('')
    setActiveIndex(-1)
    setError(null)
    setRepeat('never')
    typeTouched.current = false
    // defaultAccountId is read when the sheet opens, not tracked while it's open
  }, [transaction, open])

  /** Carry over the fields of the last transaction with this label, never clobbering user input. */
  function applyFields(t: Transaction) {
    setAmount(prev => (prev.trim() ? prev : String(t.amount)))
    setCategories(prev => (prev.length ? prev : [...t.categories]))
    if (!typeTouched.current) setType(t.type)
  }

  function pickSuggestion(t: Transaction) {
    setLabel(t.label)
    applyFields(t)
    setActiveIndex(-1)
    setLabelFocused(false)
  }

  // Typing a label that exactly matches an existing one fills the rest too.
  // Driven from onChange rather than an effect: an effect would also fire on the
  // reset pass when the sheet opens, re-applying the previous entry's fields.
  // Skipped in edit mode, where the record's own label would pull in another's.
  function handleLabelChange(value: string) {
    setLabel(value)
    setActiveIndex(-1)
    if (transaction) return
    const match = byLabel.get(value.trim().toLowerCase())
    if (match) applyFields(match)
  }

  function addCategory(cat: string) {
    const trimmed = cat.trim()
    if (trimmed && !categories.includes(trimmed)) {
      setCategories(prev => [...prev, trimmed])
    }
    setCatInput('')
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    // The browser checks required/min on submit, but the amount is checked here
    // too: a negative expense would flip its sign in every total.
    const value = Number(amount)
    if (!label.trim()) return setError('Enter a label.')
    if (!Number.isFinite(value) || value <= 0) return setError('Enter an amount above zero.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Pick a date.')
    setSaving(true)
    try {
      await onSave(
        // '' clears the account of an existing transaction
        { label: label.trim(), amount: roundCents(value), type, date, categories, accountId },
        repeat === 'never' ? undefined : repeat,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the transaction.')
    } finally {
      setSaving(false)
    }
  }

  // An archived account stays listed for a transaction already in it
  const accountChoices = accountId && !accounts.some(a => a.id === accountId)
    ? [...accounts, ...allAccounts.filter(a => a.id === accountId)]
    : accounts

  return (
    // A Radix dialog shaped as a side sheet: Esc closes it, focus stays inside
    // while it's open and returns to the row afterwards
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-scrim-soft" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Esc first closes the label suggestions, then the sheet
          onEscapeKeyDown={e => {
            if (labelFocused && labelSuggestions.length) {
              e.preventDefault()
              setLabelFocused(false)
            }
          }}
          className={cn(
            'fixed right-0 top-0 bottom-0 z-50 w-full sm:w-[420px] bg-surface sm:border-l border-border shadow-2xl flex flex-col',
            'data-[state=open]:animate-in data-[state=open]:slide-in-from-right-full duration-200 focus:outline-none',
          )}
        >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-border">
          <DialogPrimitive.Title className="text-sm font-semibold text-text-primary">
            {transaction ? 'Edit transaction' : 'New transaction'}
          </DialogPrimitive.Title>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </DialogPrimitive.Close>
        </div>

        {/* Form */}
        <form id="transaction-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Type toggle */}
          <div className="space-y-1.5">
            <Label id="tx-type">Type</Label>
            <div className="flex rounded-md border border-border overflow-hidden" role="group" aria-labelledby="tx-type">
              {(['expense', 'income'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={type === t}
                  onClick={() => { typeTouched.current = true; setType(t) }}
                  className={cn(
                    'flex-1 py-1.5 text-sm font-medium transition-colors capitalize',
                    type === t
                      ? t === 'income' ? 'bg-income/15 text-income' : 'bg-expense/15 text-expense'
                      : 'text-text-muted hover:text-text-secondary hover:bg-surface-overlay'
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* Label */}
          <div className="space-y-1.5">
            <Label htmlFor="label">Label</Label>
            <div ref={labelRef} className="relative">
              <Input
                id="label"
                placeholder="e.g. Grocery shopping"
                value={label}
                onChange={e => handleLabelChange(e.target.value)}
                onFocus={() => setLabelFocused(true)}
                onBlur={() => setLabelFocused(false)}
                onKeyDown={e => {
                  if (!labelSuggestions.length) return
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setActiveIndex(i => Math.min(i + 1, labelSuggestions.length - 1))
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setActiveIndex(i => Math.max(i - 1, -1))
                  } else if (e.key === 'Enter' && activeIndex >= 0) {
                    e.preventDefault()
                    pickSuggestion(labelSuggestions[activeIndex])
                  } else if (e.key === 'Escape') {
                    setLabelFocused(false)
                  }
                }}
                required
                autoFocus
                autoComplete="off"
              />
              {/* preventDefault on mousedown keeps focus on the input, so onBlur can hide
                  the list immediately instead of racing a timer against the click */}
              {labelFocused && labelSuggestions.length > 0 && (
                <ul
                  className="absolute z-50 top-full left-0 right-0 mt-1 bg-surface border border-border rounded-md shadow-lg overflow-hidden"
                  onMouseDown={e => e.preventDefault()}
                >
                  {labelSuggestions.map((s, i) => {
                    const q = label.trim().toLowerCase()
                    const idx = s.label.toLowerCase().indexOf(q)
                    return (
                      <li
                        key={s.id}
                        className={cn(
                          'flex items-center justify-between gap-3 px-3 py-2 text-sm cursor-pointer transition-colors',
                          i === activeIndex
                            ? 'bg-accent/10 text-text-primary'
                            : 'text-text-secondary hover:bg-surface-overlay hover:text-text-primary'
                        )}
                        onClick={() => pickSuggestion(s)}
                      >
                        <span className="truncate">
                          {idx >= 0 ? (
                            <>
                              {s.label.slice(0, idx)}
                              <span className="text-accent font-medium">{s.label.slice(idx, idx + q.length)}</span>
                              {s.label.slice(idx + q.length)}
                            </>
                          ) : s.label}
                        </span>
                        <span className="shrink-0 text-xs text-text-muted tabular-nums">
                          {s.type === 'income' ? '+' : '-'}{formatCurrency(s.amount, currency)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Amount */}
          <div className="space-y-1.5">
            <Label htmlFor="amount">Amount</Label>
            <Input
              id="amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              required
            />
          </div>

          {/* Date */}
          <div className="space-y-1.5">
            <Label htmlFor="date">Date</Label>
            <Input
              id="date"
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              required
            />
          </div>

          {(accountChoices.length > 0 || accountId) && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-account">Account</Label>
              <AccountSelect id="tx-account" label="Account" accounts={accountChoices} value={accountId} onChange={setAccountId} none="No account" className="w-full" />
            </div>
          )}

          {/* Repeat: new transactions only; existing rules are edited on the Recurring page */}
          {!transaction && (
            <div className="space-y-1.5">
              <Label htmlFor="repeat">Repeats</Label>
              <select
                id="repeat"
                value={repeat}
                onChange={e => setRepeat(e.target.value as RecurringFrequency | 'never')}
                className="flex h-8 w-full rounded-md border border-border bg-surface-overlay px-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
              >
                <option value="never">Doesn't repeat</option>
                <option value="weekly">Every week</option>
                <option value="monthly">Every month</option>
                <option value="yearly">Every year</option>
              </select>
              {repeat !== 'never' && (
                <p className="text-2xs text-text-muted">
                  Added automatically on each date from this one. Change the schedule later under Recurring.
                </p>
              )}
            </div>
          )}

          {/* Categories */}
          <div className="space-y-1.5">
            <Label>Categories</Label>
            {categories.length > 0 && (
              <CategoryChips value={categories} onChange={setCategories} className="gap-1.5 mb-2" />
            )}
            {categories.length > 1 && (
              <p className="text-2xs text-text-muted">The starred category is the main one: charts count the transaction there. Click another to change it.</p>
            )}
            <div className="flex gap-2">
              <Input
                placeholder="Add category…"
                value={catInput}
                onChange={e => setCatInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); addCategory(catInput) }
                }}
              />
              <Button type="button" variant="outline" size="icon" onClick={() => addCategory(catInput)}>
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1 mt-2">
              {suggestedCategories.filter(c => !categories.includes(c)).map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => addCategory(cat)}
                  className="text-2xs px-1.5 py-0.5 rounded border border-border text-text-muted hover:text-text-secondary hover:border-border-strong transition-colors"
                >
                  + {cat}
                </button>
              ))}
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-4 border-t border-border flex flex-wrap items-center gap-2 justify-end">
          {error && <p role="alert" className="text-xs text-danger mr-auto">{error}</p>}
          {!error && transaction && onMakeTransfer && (
            <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={onMakeTransfer}
              title="Money moved between two of your accounts: not income or spending">
              <ArrowRightLeft className="h-3.5 w-3.5" />
              This was a transfer
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          {/* Outside the <form> in the DOM, so it's tied to it by id: a plain onClick
              would skip the browser's required/min checks. */}
          <Button type="submit" form="transaction-form" disabled={saving}>
            {saving ? 'Saving…' : transaction ? 'Save changes' : 'Add transaction'}
          </Button>
        </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
