import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useSettings } from '@/hooks/useSettings'
import { useBudgets } from '@/hooks/useBudgets'
import { useTransactions } from '@/hooks/useTransactions'
import { usePeriods } from '@/hooks/usePeriods'
import { useRecurring } from '@/hooks/useRecurring'
import { useAccounts } from '@/hooks/useAccounts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Trash2, Plus, Download, Upload, RotateCcw } from 'lucide-react'
import { categoryColor, formatCurrency, isoToday, suggestCategories } from '@/lib/utils'
import { currentBudgetStatus, type BudgetStatus } from '@/lib/metrics'
import { Checkbox } from '@/components/ui/checkbox'
import { format } from 'date-fns'
import { api, type BackupInfo } from '@/lib/api'
import { aerariumData, describeIssues } from '@/lib/schemas'
import { roundCents } from '@/lib/money'
import { deleteWithUndo, errorMessage, isPendingDelete, notify } from '@/lib/toast'
import type { AerariumData, Budget, ImportRule } from '@/types'
import { ProfileSection } from '@/components/users/ProfileSection'
import { UsersSection } from '@/components/users/UsersSection'
import { useCurrentUser } from '@/hooks/useCurrentUser'

const CURRENCIES = ['EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD']

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  // Revoking right after click() can cancel the download in some browsers
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function describeBackup(b: BackupInfo): string {
  const when = new Date(b.modifiedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return b.kind === 'daily' ? `Backup from ${when}` : `Copy taken before the restore of ${when}`
}

/** Select value for a monthly budget. Period names are trimmed, so one can't start with a space. */
const MONTHLY = ' month'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

interface PendingRestore {
  label: string
  data: AerariumData
  run: () => Promise<unknown>
}

/** A budget amount from an input: a finite number above zero, in cents. */
function parseBudgetAmount(raw: string): number | null {
  const n = Number(raw)
  return raw.trim() && Number.isFinite(n) && n > 0 ? roundCents(n) : null
}

/**
 * One budget. The amount is edited as a local draft and saved on blur or Enter:
 * saving on every keystroke raced requests and stored null when the field was
 * cleared. An invalid or empty amount goes back to the saved one.
 */
function BudgetRow({ budget, status, currency, onSave, onDelete }: {
  budget: Budget
  /** Where the budget stands now (this month, or its latest period); null if it has no period yet. */
  status: BudgetStatus | null
  currency: string
  onSave: (change: Partial<Budget>) => Promise<unknown>
  onDelete: () => void
}) {
  const [draft, setDraft] = useState(String(budget.amount))
  useEffect(() => { setDraft(String(budget.amount)) }, [budget.amount])
  const scope = budget.periodLabel ? `“${budget.periodLabel}” period` : 'month'

  async function save(change: Partial<Budget>, undo?: () => void) {
    try {
      await onSave(change)
    } catch (e) {
      undo?.()
      notify({ title: `Couldn't save the ${budget.category} budget: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  function commit() {
    const amount = parseBudgetAmount(draft)
    if (amount === null) return setDraft(String(budget.amount))
    if (amount !== budget.amount) save({ amount }, () => setDraft(String(budget.amount)))
  }

  const left = status ? status.available - status.spent : 0

  return (
    <div className="p-3 rounded-md bg-surface border border-border space-y-2">
      <div className="flex items-center gap-3">
        <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: categoryColor(budget.category) }} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm text-text-primary truncate">{budget.category}</span>
          <span className="block text-2xs text-text-muted">per {scope}</span>
        </span>
        <Input
          type="number"
          inputMode="decimal"
          className="w-28 text-right"
          aria-label={`${budget.category} budget per ${scope}`}
          value={draft}
          min={0}
          step="0.01"
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur()
            else if (e.key === 'Escape') setDraft(String(budget.amount))
          }}
        />
        <Button variant="ghost" size="icon" onClick={onDelete} aria-label={`Delete the ${budget.category} budget per ${scope}`}>
          <Trash2 className="h-3.5 w-3.5 text-text-muted hover:text-danger" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pl-5 text-2xs">
        {status ? (
          <span className="text-text-muted">
            {status.span.name}: {formatCurrency(status.spent, currency)} spent
            {status.carried > 0 && <> · <span className="text-danger">{formatCurrency(status.carried, currency)} overspent before</span></>}
            {' · '}
            <span className={left < 0 ? 'text-danger' : 'text-success'}>
              {left < 0 ? `${formatCurrency(-left, currency)} over` : `${formatCurrency(left, currency)} left`}
            </span>
          </span>
        ) : (
          <span className="text-text-disabled">No “{budget.periodLabel}” period has started yet</span>
        )}
        <label className="flex items-center gap-1.5 text-text-muted cursor-pointer">
          <Checkbox
            checked={!!budget.carryFrom}
            onCheckedChange={on => save({ carryFrom: on === true ? (status ? format(status.span.start, 'yyyy-MM-dd') : isoToday()) : '' })}
          />
          Carry overspending forward
        </label>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { user } = useCurrentUser()
  const { hash } = useLocation()
  const { settings, update } = useSettings()
  const { budgets, create, update: updateBudget, remove } = useBudgets()
  const { transactions } = useTransactions()
  const { periods } = usePeriods()
  const { rules: recurring } = useRecurring()
  const { accounts, transfers } = useAccounts()
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null)
  const [newCategory, setNewCategory] = useState('')
  const [newScope, setNewScope] = useState(MONTHLY)
  const [newAmount, setNewAmount] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [rules, setRules] = useState<ImportRule[]>([])

  useEffect(() => { api.backups.list().then(setBackups).catch(() => {}) }, [])

  // The user menu links to #profile and #users
  useEffect(() => {
    if (!hash) return
    // Scroll this page's own list only: scrollIntoView would also nudge the
    // fixed app shell around it
    const id = requestAnimationFrame(() => {
      const target = document.getElementById(hash.slice(1))
      const list = target?.closest('[data-settings-scroll]')
      if (target && list) list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top - 16
    })
    return () => cancelAnimationFrame(id)
  }, [hash])

  useEffect(() => {
    api.imports.rules()
      .then(list => setRules(list.filter(r => !isPendingDelete(r.id))))
      .catch(() => {})
  }, [])

  function deleteRule(rule: ImportRule) {
    deleteWithUndo({
      title: `Deleted the rule for “${rule.key}”`,
      ids: [rule.id],
      hide: () => setRules(prev => prev.filter(r => r.id !== rule.id)),
      restore: () => setRules(prev => [...prev.filter(r => r.id !== rule.id), rule]),
      commit: () => api.imports.deleteRule(rule.id),
    })
  }

  async function handleExport() {
    try {
      saveBlob(await api.settings.export(), 'aerarium.json')
    } catch (e) {
      notify({ title: `Export failed: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  function handleImportClick() {
    setImportError(null)
    fileRef.current?.click()
  }

  /** Check a backup file with the server's own schema, so problems show before anything is sent. */
  function checkBackup(text: string): AerariumData {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw new Error('This file is not valid JSON.')
    }
    const result = aerariumData.safeParse(json)
    if (!result.success) throw new Error(`This file can't be restored: ${describeIssues(result.error)}`)
    return result.data
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportError(null)
    try {
      const data = checkBackup(await file.text())
      setPendingRestore({ label: file.name, data, run: () => api.settings.import(data) })
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid file')
    }
  }

  async function askRestoreBackup(b: BackupInfo) {
    setImportError(null)
    try {
      const data = checkBackup(await (await api.backups.download(b.name)).text())
      setPendingRestore({ label: describeBackup(b), data, run: () => api.backups.restore(b.name) })
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not read that backup')
    }
  }

  async function confirmRestore() {
    if (!pendingRestore) return
    setImporting(true)
    try {
      await pendingRestore.run()
      window.location.reload()
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Restore failed')
      setImporting(false)
      setPendingRestore(null)
    }
  }

  async function downloadBackup(b: BackupInfo) {
    try {
      saveBlob(await api.backups.download(b.name), b.name)
    } catch (e) {
      notify({ title: `Download failed: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  // Every category you use, built-ins first: a budget is matched against
  // transaction categories, so custom ones ("Restaurant", "Rent"…) need one too
  const periodLabels = useMemo(() => [...new Set(periods.map(p => p.label))].sort(), [periods])
  const newPeriodLabel = newScope === MONTHLY ? undefined : newScope
  const budgetable = useMemo(
    () => suggestCategories(transactions).filter(c =>
      !budgets.some(b => b.category === c && (b.periodLabel ?? MONTHLY) === newScope)),
    [transactions, budgets, newScope],
  )
  const sortedBudgets = useMemo(
    () => [...budgets].sort((a, b) =>
      a.category.localeCompare(b.category) || (a.periodLabel ?? '').localeCompare(b.periodLabel ?? '')),
    [budgets],
  )
  const newAmountValue = parseBudgetAmount(newAmount)

  const statusOf = (b: Budget) => currentBudgetStatus(transactions, periods, b, new Date())

  async function addBudget() {
    if (!newCategory || newAmountValue === null) return
    try {
      await create({ category: newCategory, amount: newAmountValue, periodLabel: newPeriodLabel })
      setNewCategory(''); setNewAmount('')
    } catch (e) {
      notify({ title: `Couldn't add the budget: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 sm:px-6 py-4 border-b border-border">
        <h1 className="text-sm font-semibold text-text-primary">Settings</h1>
      </div>

      <div data-settings-scroll className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-8 max-w-lg w-full">
        <ProfileSection />
        {user.role === 'admin' && <UsersSection />}

        {/* Currency */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">General</h2>
          <div className="space-y-1.5">
            <Label>Currency</Label>
            <Select value={settings.currency} onValueChange={v => update({ currency: v })}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCIES.map(c => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </section>

        {/* Budgets */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Budgets</h2>
          <p className="text-xs text-text-muted">
            A spending cap per category, for each month or for each period with a given name (a pay cycle, a trip…).
            A budget counts every expense tagged with its category, even when it's not the transaction's main one.
            With “Carry overspending forward”, going over takes the excess off the next month or period; unspent budget doesn't carry.
          </p>

          <div className="space-y-2">
            {sortedBudgets.map(b => (
              <BudgetRow
                key={b.id}
                budget={b}
                status={statusOf(b)}
                currency={settings.currency}
                onSave={change => updateBudget(b.id, change)}
                onDelete={() => remove(b)}
              />
            ))}
          </div>

          {/* Add budget */}
          <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); addBudget() }}>
            <Select value={newCategory} onValueChange={setNewCategory}>
              <SelectTrigger className="flex-1 min-w-32" aria-label="Budget category">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                {budgetable.map(c => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={newScope} onValueChange={v => { setNewScope(v); setNewCategory('') }}>
              <SelectTrigger className="w-40" aria-label="Budget applies to">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={MONTHLY}>Per month</SelectItem>
                {periodLabels.map(l => (
                  <SelectItem key={l} value={l}>Per “{l}” period</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="number"
              inputMode="decimal"
              placeholder="Amount"
              aria-label="Budget amount"
              className="w-28"
              value={newAmount}
              min={0}
              step="0.01"
              onChange={e => setNewAmount(e.target.value)}
            />
            <Button type="submit" size="icon" aria-label="Add budget" disabled={!newCategory || newAmountValue === null}>
              <Plus className="h-4 w-4" />
            </Button>
          </form>
        </section>

        {/* Import rules */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">CSV import rules</h2>
          <p className="text-xs text-text-muted">
            How each bank label was filed in past CSV imports. They're applied automatically next time;
            delete one to classify that merchant again from scratch.
          </p>
          {rules.length === 0 ? (
            <p className="text-xs text-text-disabled">No rules yet — they're learned when you import a CSV.</p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-md border border-border divide-y divide-border">
              {[...rules].sort((a, b) => a.key.localeCompare(b.key)).map(r => (
                <div key={r.id} className="flex items-center gap-3 px-3 py-1.5 group">
                  <span className="font-mono text-2xs text-text-muted w-40 truncate" title={r.key}>{r.key}</span>
                  <span className="text-sm text-text-primary truncate">{r.label}</span>
                  <span className="flex flex-wrap gap-1 flex-1">
                    {r.categories.map(c => (
                      <span
                        key={c}
                        className="chip inline-flex items-center rounded px-1.5 py-0.5 text-2xs font-medium"
                        style={{ '--chip': categoryColor(c) } as React.CSSProperties}
                      >
                        {c}
                      </span>
                    ))}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => deleteRule(r)}
                    aria-label={`Delete the rule for ${r.key}`}
                  >
                    <Trash2 className="h-3 w-3 text-text-muted hover:text-danger" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Data */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Data</h2>
          <p className="text-xs text-text-muted">Export your data as a JSON file, or import a previously exported file to restore it. The file is checked before anything is replaced. Only your own data is exported or replaced, never other users' or sign-in details.</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download className="h-3.5 w-3.5" />
              Export
            </Button>
            <Button variant="outline" size="sm" onClick={handleImportClick}>
              <Upload className="h-3.5 w-3.5" />
              Import
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>
          {importError && (
            <p role="alert" className="text-xs text-danger">{importError}</p>
          )}
        </section>

        {/* Backups */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Backups</h2>
          <p className="text-xs text-text-muted">
            Aerarium copies your data before the first change of each day (the last 30 are kept),
            and before any restore replaces it.
          </p>
          {backups.length === 0 ? (
            <p className="text-xs text-text-disabled">No backups yet — the first one is made the next time you change something.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-md border border-border divide-y divide-border">
              {backups.map(b => (
                <div key={b.name} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-text-primary truncate">{describeBackup(b)}</span>
                    <span className="block text-2xs text-text-muted">{(b.size / 1024).toFixed(0)} KB</span>
                  </span>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => downloadBackup(b)} aria-label={`Download ${describeBackup(b)}`} title="Download">
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => askRestoreBackup(b)} aria-label={`Restore ${describeBackup(b)}`} title="Restore">
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <Dialog open={!!pendingRestore} onOpenChange={open => { if (!open && !importing) setPendingRestore(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Replace all your data?</DialogTitle>
          </DialogHeader>
          {pendingRestore && (
            <div className="space-y-3 text-sm text-text-secondary">
              <p>
                All your data in Aerarium will be replaced by <span className="text-text-primary">{pendingRestore.label}</span>.
              </p>
              <table className="w-full text-xs tabular-nums">
                <thead>
                  <tr className="text-text-muted">
                    <th className="text-left font-medium py-1" />
                    <th className="text-right font-medium py-1">Now</th>
                    <th className="text-right font-medium py-1">After</th>
                  </tr>
                </thead>
                <tbody>
                  {([
                    ['Transactions', transactions.length, pendingRestore.data.transactions.length],
                    ['Periods', periods.length, pendingRestore.data.periods.length],
                    ['Budgets', budgets.length, pendingRestore.data.budgets.length],
                    ['Import rules', rules.length, pendingRestore.data.importRules.length],
                    ['Recurring', recurring.length, pendingRestore.data.recurring.length],
                    ['Accounts', accounts.length, pendingRestore.data.accounts.length],
                    ['Transfers', transfers.length, pendingRestore.data.transfers.length],
                  ] as const).map(([what, now, after]) => (
                    <tr key={what} className="border-t border-border">
                      <td className="py-1">{what}</td>
                      <td className="py-1 text-right">{now}</td>
                      <td className={`py-1 text-right ${after < now ? 'text-warning' : 'text-text-primary'}`}>{after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-text-muted">
                A copy of your current data is saved under Backups first, so this can be undone by restoring it.
                {pendingRestore.data.transactions.length < transactions.length &&
                  ` This file has ${plural(transactions.length - pendingRestore.data.transactions.length, 'fewer transaction')}.`}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingRestore(null)} disabled={importing}>Cancel</Button>
            <Button variant="danger" onClick={confirmRestore} disabled={importing}>
              {importing ? 'Restoring…' : 'Replace my data'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}