import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@/hooks/useSettings'
import { useBudgets } from '@/hooks/useBudgets'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Trash2, Plus, Download, Upload } from 'lucide-react'
import { categoryColor, DEFAULT_CATEGORIES } from '@/lib/utils'
import { api } from '@/lib/api'
import type { AerariumData, ImportRule } from '@/types'

const CURRENCIES = ['EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD']

export default function SettingsPage() {
  const { settings, update } = useSettings()
  const { budgets, create, update: updateBudget, remove } = useBudgets()
  const [newCategory, setNewCategory] = useState('')
  const [newAmount, setNewAmount] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [rules, setRules] = useState<ImportRule[]>([])

  useEffect(() => { api.imports.rules().then(setRules).catch(() => {}) }, [])

  async function deleteRule(id: string) {
    await api.imports.deleteRule(id)
    setRules(prev => prev.filter(r => r.id !== id))
  }

  async function handleExport() {
    const blob = await api.settings.export()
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

  async function addBudget() {
    if (!newCategory || !newAmount) return
    await create({ category: newCategory, amount: parseFloat(newAmount) })
    setNewCategory(''); setNewAmount('')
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
            {budgets.map(b => (
              <div key={b.id} className="flex items-center gap-3 p-3 rounded-md bg-surface border border-border">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: categoryColor(b.category) }}
                />
                <span className="text-sm text-text-primary flex-1">{b.category}</span>
                <Input
                  type="number"
                  className="w-28 text-right"
                  value={b.amount}
                  min={0}
                  step={1}
                  onChange={e => updateBudget(b.id, { amount: parseFloat(e.target.value) })}
                />
                <Button variant="ghost" size="icon" onClick={() => remove(b.id)}>
                  <Trash2 className="h-3.5 w-3.5 text-text-muted hover:text-danger" />
                </Button>
              </div>
            ))}
          </div>

          {/* Add budget */}
          <div className="flex gap-2">
            <Select value={newCategory} onValueChange={setNewCategory}>
              <SelectTrigger className="flex-1">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                {DEFAULT_CATEGORIES.filter(c => !budgets.find(b => b.category === c)).map(c => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="number"
              placeholder="Amount"
              className="w-28"
              value={newAmount}
              min={0}
              onChange={e => setNewAmount(e.target.value)}
            />
            <Button size="icon" onClick={addBudget} disabled={!newCategory || !newAmount}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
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
                  <Button variant="ghost" size="icon" className="h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => deleteRule(r.id)}>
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
