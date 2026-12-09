import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '@/hooks/useSettings'
import { useBudgets } from '@/hooks/useBudgets'
import { useTransactions } from '@/hooks/useTransactions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Trash2, Plus, Download, Upload } from 'lucide-react'
import { categoryColor, suggestCategories } from '@/lib/utils'
import { api } from '@/lib/api'
import { deleteWithUndo, errorMessage, isPendingDelete, notify } from '@/lib/toast'
import type { AerariumData, Budget, ImportRule } from '@/types'

const CURRENCIES = ['EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD']

/** A budget amount from an input: a finite number above zero, in cents. */
function parseBudgetAmount(raw: string): number | null {
  const n = Number(raw)
  return raw.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

/**
 * One budget. The amount is edited as a local draft and saved on blur or Enter:
 * saving on every keystroke raced requests and stored null when the field was
 * cleared. An invalid or empty amount goes back to the saved one.
 */
function BudgetRow({ budget, onSave, onDelete }: {
  budget: Budget
  onSave: (amount: number) => Promise<unknown>
  onDelete: () => void
}) {
  const [draft, setDraft] = useState(String(budget.amount))
  useEffect(() => { setDraft(String(budget.amount)) }, [budget.amount])

  async function commit() {
    const amount = parseBudgetAmount(draft)
    if (amount === null) return setDraft(String(budget.amount))
    if (amount === budget.amount) return
    try {
      await onSave(amount)
    } catch (e) {
      setDraft(String(budget.amount))
      notify({ title: `Couldn't save the ${budget.category} budget: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  return (
    <div className="flex items-center gap-3 p-3 rounded-md bg-surface border border-border">
      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: categoryColor(budget.category) }} />
      <span className="text-sm text-text-primary flex-1">{budget.category}</span>
      <Input
        type="number"
        className="w-28 text-right"
        aria-label={`${budget.category} monthly budget`}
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
      <Button variant="ghost" size="icon" onClick={onDelete} aria-label={`Delete the ${budget.category} budget`}>
        <Trash2 className="h-3.5 w-3.5 text-text-muted hover:text-danger" />
      </Button>
    </div>
  )
}

export default function SettingsPage() {
  const { settings, update } = useSettings()
  const { budgets, create, update: updateBudget, remove } = useBudgets()
  const { transactions } = useTransactions()
  const [newCategory, setNewCategory] = useState('')
  const [newAmount, setNewAmount] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [rules, setRules] = useState<ImportRule[]>([])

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
    let blob: Blob
    try {
      blob = await api.settings.export()
    } catch (e) {
      notify({ title: `Export failed: ${errorMessage(e, 'server error')}`, variant: 'error' })
      return
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'aerarium.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  function handleImportClick() {
    setImportError(null)
    fileRef.current?.click()
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true)
    setImportError(null)
    try {
      const text = await file.text()
      const data = JSON.parse(text) as AerariumData
      const required = ['transactions', 'periods', 'budgets', 'dashboard', 'settings']
      const missing = required.filter(k => !(k in data))
      if (missing.length) throw new Error(`Missing keys: ${missing.join(', ')}`)
      await api.settings.import(data)
      window.location.reload()
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid file')
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  // Every category you use, built-ins first: a budget is matched against
  // transaction categories, so custom ones ("Restaurant", "Rent"…) need one too
  const budgetable = useMemo(
    () => suggestCategories(transactions).filter(c => !budgets.some(b => b.category === c)),
    [transactions, budgets],
  )
  const sortedBudgets = useMemo(
    () => [...budgets].sort((a, b) => a.category.localeCompare(b.category)),
    [budgets],
  )
  const newAmountValue = parseBudgetAmount(newAmount)

  async function addBudget() {
    if (!newCategory || newAmountValue === null) return
    try {
      await create({ category: newCategory, amount: newAmountValue })
      setNewCategory(''); setNewAmount('')
    } catch (e) {
      notify({ title: `Couldn't add the budget: ${errorMessage(e, 'server error')}`, variant: 'error' })
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-border">
        <h1 className="text-sm font-semibold text-text-primary">Settings</h1>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-8 max-w-lg">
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
          <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Monthly Budgets</h2>
          <p className="text-xs text-text-muted">Set a monthly spending cap per category. Used in the budget-vs-actual dashboard card.</p>

          <div className="space-y-2">
            {sortedBudgets.map(b => (
              <BudgetRow
                key={b.id}
                budget={b}
                onSave={amount => updateBudget(b.id, { amount })}
                onDelete={() => remove(b)}
              />
            ))}
          </div>

          {/* Add budget */}
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); addBudget() }}>
            <Select value={newCategory} onValueChange={setNewCategory}>
              <SelectTrigger className="flex-1" aria-label="Budget category">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                {budgetable.map(c => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="number"
              placeholder="Amount"
              aria-label="Monthly amount"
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
          <p className="text-xs text-text-muted">Export your full data as a JSON file, or import a previously exported file to restore it.</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download className="h-3.5 w-3.5" />
              Export
            </Button>
            <Button variant="outline" size="sm" onClick={handleImportClick} disabled={importing}>
              <Upload className="h-3.5 w-3.5" />
              {importing ? 'Importing…' : 'Import'}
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
            <p className="text-xs text-danger">{importError}</p>
          )}
        </section>
      </div>
    </div>
  )
}
