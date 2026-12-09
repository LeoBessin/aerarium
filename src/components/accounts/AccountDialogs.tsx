import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { accountInput, describeIssues, transferInput } from '@/lib/schemas'
import { errorMessage } from '@/lib/toast'
import { cn, isoToday } from '@/lib/utils'
import type { Account, Transfer } from '@/types'

export const ACCOUNT_COLORS = [
  '#5e6ad2', '#4caf7d', '#e05c5c', '#f5a623', '#a78bfa',
  '#38bdf8', '#fb923c', '#34d399', '#60a5fa', '#f472b6',
]

/**
 * An account picker. `none` adds a "No account" choice with that label, picked
 * when `value` is ''. A null value shows the placeholder (for an action menu
 * such as "Move to…", which doesn't keep a selection).
 */
export function AccountSelect({ accounts, value, onChange, none, label, className, id, placeholder = 'Choose an account' }: {
  accounts: Account[]
  value: string | null
  onChange: (id: string) => void
  none?: string
  label: string
  className?: string
  id?: string
  placeholder?: string
}) {
  // Radix Select uses '' for "nothing selected", so "No account" needs another value
  const NONE = ' none'
  const selectValue = value === null ? '' : value || (none ? NONE : '')
  return (
    <Select value={selectValue} onValueChange={v => onChange(v === NONE ? '' : v)}>
      <SelectTrigger id={id} className={className} aria-label={label}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {none && <SelectItem value={NONE}>{none}</SelectItem>}
        {accounts.map(a => (
          <SelectItem key={a.id} value={a.id}>
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: a.color }} aria-hidden />
              {a.name}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// ── Account ────────────────────────────────────────────────────────────────

export function AccountDialog({ open, onOpenChange, account, onSave, onDelete }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  account: Account | null
  onSave: (input: Omit<Account, 'id'>) => Promise<unknown>
  onDelete?: () => void
}) {
  const [name, setName] = useState('')
  const [color, setColor] = useState(ACCOUNT_COLORS[0])
  const [opening, setOpening] = useState('0')
  const [archived, setArchived] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)

  const key = open ? account?.id ?? 'new' : null
  if (key !== loadedFor) {
    setLoadedFor(key)
    if (open) {
      setName(account?.name ?? '')
      setColor(account?.color ?? ACCOUNT_COLORS[0])
      setOpening(String(account?.openingBalance ?? 0))
      setArchived(!!account?.archived)
      setError(null)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = accountInput.safeParse({
      name, color, openingBalance: Number(opening.replace(',', '.')), archived: archived || undefined,
    })
    if (!parsed.success || !opening.trim()) {
      return setError(parsed.success ? 'Opening balance is required' : describeIssues(parsed.error, 1))
    }
    setSaving(true)
    setError(null)
    try {
      await onSave(parsed.data)
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err, 'Could not save'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{account ? 'Edit account' : 'New account'}</DialogTitle>
        </DialogHeader>
        <form id="account-form" onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="acc-name">Name</Label>
            <Input id="acc-name" value={name} onChange={e => setName(e.target.value)} placeholder="Current account, Savings, Cash…" required autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="acc-opening">Opening balance</Label>
            <Input id="acc-opening" type="number" inputMode="decimal" step="0.01" value={opening} onChange={e => setOpening(e.target.value)} required />
            <p className="text-2xs text-text-muted">The balance before the first transaction you record in it. Negative for a debt or an overdraft.</p>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-xs font-medium text-text-secondary">Color</legend>
            <div className="flex flex-wrap gap-2">
              {ACCOUNT_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                  aria-pressed={color === c}
                  className={cn('h-6 w-6 rounded-full transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-accent', color === c && 'ring-2 ring-offset-2 ring-offset-surface ring-text-primary scale-110')}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </fieldset>
          {account && (
            <label className="flex items-start gap-2 text-sm text-text-secondary cursor-pointer">
              <Checkbox checked={archived} onCheckedChange={v => setArchived(v === true)} className="mt-0.5" />
              <span>
                Archived
                <span className="block text-2xs text-text-muted">Closed accounts: hidden from pickers, history and balance kept.</span>
              </span>
            </label>
          )}
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </form>
        <DialogFooter className="gap-2">
          {onDelete && (
            <Button type="button" variant="danger" size="sm" className="sm:mr-auto" onClick={onDelete}>Delete</Button>
          )}
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="account-form" disabled={saving}>{saving ? 'Saving…' : account ? 'Save' : 'Create'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Transfer ───────────────────────────────────────────────────────────────

export type TransferDraft = Omit<Transfer, 'id'>

/**
 * Create or edit a transfer. Opened from a transaction ("this was a transfer"),
 * `lockedSide` keeps that transaction's own account on its side, and the
 * transaction is described so it's clear it will be replaced.
 */
export function TransferDialog({ open, onOpenChange, accounts, initial, title, description, onSave }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Accounts offered (archived ones are left out by the caller, except those already used). */
  accounts: Account[]
  initial: Partial<TransferDraft> & { key: string }
  title: string
  description?: string
  onSave: (input: TransferDraft) => Promise<unknown>
}) {
  const [draft, setDraft] = useState<Partial<TransferDraft>>({})
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)

  const key = open ? initial.key : null
  if (key !== loadedFor) {
    setLoadedFor(key)
    if (open) {
      const { key: _k, ...rest } = initial
      setDraft({ date: isoToday(), ...rest })
      setAmount(rest.amount ? String(rest.amount) : '')
      setError(null)
    }
  }

  const set = (patch: Partial<TransferDraft>) => setDraft(d => ({ ...d, ...patch }))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = transferInput.safeParse({ ...draft, amount: Number(amount.replace(',', '.')) })
    if (!parsed.success) return setError(describeIssues(parsed.error, 1))
    setSaving(true)
    setError(null)
    try {
      await onSave(parsed.data)
      onOpenChange(false)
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
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form id="transfer-form" onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="tr-from">From</Label>
              <AccountSelect id="tr-from" label="From account" accounts={accounts} value={draft.fromAccountId ?? ''} onChange={v => set({ fromAccountId: v })} />
            </div>
            <ArrowRight className="h-4 w-4 mb-2 text-text-muted" aria-hidden />
            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="tr-to">To</Label>
              <AccountSelect id="tr-to" label="To account" accounts={accounts} value={draft.toAccountId ?? ''} onChange={v => set({ toAccountId: v })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tr-amount">Amount</Label>
              <Input id="tr-amount" type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tr-date">Date</Label>
              <Input id="tr-date" type="date" value={draft.date ?? ''} onChange={e => set({ date: e.target.value })} required />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-label">Note <span className="text-text-muted font-normal">(optional)</span></Label>
            <Input id="tr-label" value={draft.label ?? ''} onChange={e => set({ label: e.target.value })} />
          </div>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </form>
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="transfer-form" disabled={saving}>{saving ? 'Saving…' : 'Save transfer'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
