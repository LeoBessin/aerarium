import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronRight, FileUp, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { CategoryChips } from '@/components/ui/category-chips'
import { useSettings } from '@/hooks/useSettings'
import { useAccounts } from '@/hooks/useAccounts'
import { AccountSelect } from '@/components/accounts/AccountDialogs'
import { api } from '@/lib/api'
import {
  buildImport, buildLabelIndex, decodeCsv, needsReview, parseBankCsv,
  type ClassSource, type ImportGroup, type ImportRow,
} from '@/lib/bankImport'
import { cn, formatCurrency, formatDate, suggestCategories } from '@/lib/utils'
import type { Transaction, Transfer } from '@/types'

const LAST_ACCOUNT_KEY = 'aerarium:import-account'

/**
 * What a new bank row is checked against, seen from the account being imported
 * into: its transactions and those in no account, plus its transfers as the
 * expense (out) or income (in) they look like on the statement. A transfer
 * made from an imported row keeps its bank reference, so it isn't imported again.
 */
function comparableEntries(transactions: Transaction[], transfers: Transfer[], accountId: string): Transaction[] {
  const own = transactions.filter(t => !t.accountId || !accountId || t.accountId === accountId)
  const moves = transfers
    .filter(t => (accountId ? t.fromAccountId === accountId || t.toAccountId === accountId : !!t.importRef))
    .map((t): Transaction => ({
      id: t.id,
      label: t.label ?? 'Transfer',
      amount: t.amount,
      type: t.fromAccountId === accountId ? 'expense' : 'income',
      date: t.date,
      categories: [],
      ...(t.importRef ? { importRef: t.importRef } : {}),
    }))
  return [...own, ...moves]
}

/**
 * `flagged` is fixed at load so a merchant doesn't vanish from "Needs review" mid-edit.
 * `baseCategories` is what the classifier proposed; `categoriesEdited` records that
 * you set categories by hand, after which typing a label never replaces them.
 */
type Group = ImportGroup & {
  edited: boolean
  open: boolean
  flagged: boolean
  baseCategories: string[]
  categoriesEdited: boolean
}
type Filter = 'all' | 'review' | 'skipped'

const SOURCE_BADGE: Record<ClassSource | 'edited', { text: string; className: string; title: string }> = {
  rule: { text: 'Learned', className: 'bg-success/10 text-success', title: 'Classified like the last time you imported this merchant' },
  match: { text: 'Matched', className: 'bg-accent/10 text-accent', title: 'Matched to one of your existing labels' },
  guess: { text: 'Bank guess', className: 'bg-warning/10 text-warning', title: "Category guessed from the bank's own classification — check it" },
  none: { text: 'Unknown', className: 'bg-danger/10 text-danger', title: 'Nothing to go on — pick a label and categories' },
  edited: { text: 'Edited', className: 'bg-surface-overlay text-text-secondary', title: 'Set by you; remembered for next time' },
}

const STATUS_TEXT: Record<ImportRow['status'], string> = {
  new: '',
  imported: 'Already imported',
  duplicate: 'Possible duplicate',
  internal: 'Internal transfer',
}

export default function ImportPage() {
  const navigate = useNavigate()
  const { settings } = useSettings()
  const { accounts, transfers } = useAccounts()
  const activeAccounts = useMemo(() => accounts.filter(a => !a.archived), [accounts])
  // The account the file comes from; the last one used is offered again
  const [accountId, setAccountId] = useState(() => {
    try { return localStorage.getItem(LAST_ACCOUNT_KEY) ?? '' } catch { return '' }
  })
  const chosenAccount = activeAccounts.find(a => a.id === accountId)
  const fileRef = useRef<HTMLInputElement>(null)
  const [existing, setExisting] = useState<Transaction[] | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [unreadLines, setUnreadLines] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => { api.transactions.list().then(setExisting).catch(e => setError(String(e))) }, [])

  const index = useMemo(() => buildLabelIndex(existing ?? []), [existing])
  const knownLabels = useMemo(
    () => [...index.byLabel.values()].sort((a, b) => b.freq - a.freq).map(e => e.label),
    [index],
  )
  const knownCategories = useMemo(() => suggestCategories(existing ?? []), [existing])

  const loadFile = useCallback(async (file: File) => {
    if (!existing) return // the picker stays disabled until transactions have loaded
    setError(null)
    setNotice(null)
    try {
      const rules = await api.imports.rules()
      const { rows: parsed, skipped } = parseBankCsv(decodeCsv(await file.arrayBuffer()))
      setUnreadLines(skipped)
      const built = buildImport(parsed, comparableEntries(existing, transfers, chosenAccount?.id ?? ''), rules, index)
        // Unresolved merchants first, then the ones with the most rows. Sorted once
        // here, not on render, so a row doesn't jump away while you edit it.
        .sort((a, b) =>
          Number(needsReview(b)) - Number(needsReview(a)) ||
          b.rows.length - a.rows.length ||
          a.label.localeCompare(b.label),
        )
      setGroups(built.map(g => ({
        ...g,
        edited: false,
        open: false,
        flagged: needsReview(g),
        baseCategories: [...g.categories],
        categoriesEdited: false,
      })))
      setFileName(file.name)
      setFilter('all')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [existing, index, transfers, chosenAccount])

  // ── Group edits ────────────────────────────────────────────────────────────

  const patchGroup = (key: string, fn: (g: Group) => Partial<Group>) =>
    setGroups(prev => prev.map(g => (g.key === key ? { ...g, ...fn(g) } : g)))

  function setLabel(key: string, label: string) {
    // One of your labels brings its usual categories along; typing past it
    // ("Uber" → "Uber Eats") restores the proposal. Hand-picked categories stay put.
    const entry = index.byLabel.get(label.trim().toLowerCase())
    patchGroup(key, g => ({
      label,
      edited: true,
      ...(g.categoriesEdited ? {} : { categories: entry ? [...entry.categories] : [...g.baseCategories] }),
    }))
  }

  const setCategories = (key: string, categories: string[]) =>
    patchGroup(key, () => ({ categories, edited: true, categoriesEdited: true }))

  const toggleRow = (key: string, uid: string) =>
    patchGroup(key, g => ({ rows: g.rows.map(r => (r.uid === uid ? { ...r, include: !r.include } : r)) }))

  function toggleGroup(key: string) {
    patchGroup(key, g => {
      if (g.rows.some(r => r.include)) return { rows: g.rows.map(r => ({ ...r, include: false })) }
      const hasNew = g.rows.some(r => r.status === 'new')
      return { rows: g.rows.map(r => ({ ...r, include: hasNew ? r.status === 'new' : true })) }
    })
  }

  // ── Derived ────────────────────────────────────────────────────────────────

  const isReview = (g: Group) => !g.edited && needsReview(g)
  const allRows = groups.flatMap(g => g.rows)
  const stats = {
    include: allRows.filter(r => r.include).length,
    review: groups.filter(isReview).length,
    duplicates: allRows.filter(r => r.status === 'duplicate' || r.status === 'imported').length,
    skipped: allRows.filter(r => !r.include).length,
  }

  const visible = groups.filter(g =>
    filter === 'review' ? g.flagged
      : filter === 'skipped' ? g.rows.some(r => !r.include)
        : true,
  )

  async function handleImport() {
    setSaving(true)
    setError(null)
    try {
      const transactions = groups.flatMap(g =>
        g.rows.filter(r => r.include).map(r => ({
          label: g.label.trim() || g.bankLabel,
          amount: r.amount,
          type: r.type,
          date: r.date,
          categories: g.categories,
          importRef: r.importRef,
          ...(chosenAccount ? { accountId: chosenAccount.id } : {}),
        })),
      )
      // Remember every merchant you imported or touched, so next time it's automatic
      const rules = groups
        .filter(g => g.edited || g.rows.some(r => r.include))
        .map(g => ({ key: g.key, label: g.label.trim() || g.bankLabel, categories: g.categories }))
      const result = await api.imports.commit(transactions, rules)
      if (result.skipped === 0) {
        navigate('/transactions')
        return
      }
      // Don't leave silently when the server dropped rows
      setNotice(
        `Imported ${result.created} transaction${result.created !== 1 ? 's' : ''}. ` +
        `${result.skipped} were already in Aerarium (same bank reference) and were not added again.`,
      )
      setGroups([])
      setFileName(null)
      setSaving(false)
      // The next file must be checked against what was just added
      setExisting(await api.transactions.list())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSaving(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      accept=".csv,text/csv"
      className="hidden"
      onChange={e => {
        const f = e.target.files?.[0]
        if (f) loadFile(f)
        e.target.value = ''
      }}
    />
  )

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate('/transactions')} title="Back to transactions">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1 min-w-0">
          <h1 className="text-sm font-semibold text-text-primary">Import bank transactions</h1>
          <p className="text-xs text-text-muted mt-0.5 truncate">
            {fileName ?? 'Upload a CSV export from your bank'}
            {fileName && chosenAccount && ` · into ${chosenAccount.name}`}
          </p>
        </div>
        {fileName && (
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
            <FileUp className="h-3.5 w-3.5" />
            Another file
          </Button>
        )}
        {fileInput}
      </div>

      {error && (
        <div className="mx-4 sm:mx-6 mt-4 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {notice && (
        <div className="mx-4 sm:mx-6 mt-4 rounded-md border border-border bg-surface-overlay px-3 py-2 text-xs text-text-secondary flex items-center gap-3">
          <span className="flex-1">{notice}</span>
          <Button variant="outline" size="sm" onClick={() => navigate('/transactions')}>View transactions</Button>
        </div>
      )}

      {fileName && unreadLines > 0 && (
        <div className="mx-4 sm:mx-6 mt-4 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          {unreadLines} line{unreadLines !== 1 ? 's' : ''} in the file had no readable date or amount and
          {unreadLines !== 1 ? ' were' : ' was'} left out.
        </div>
      )}

      {!fileName ? (
        <div className="flex-1 p-4 sm:p-6 space-y-4">
          {activeAccounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="import-account" className="text-text-secondary">Account this file comes from</label>
              <AccountSelect
                id="import-account"
                label="Account this file comes from"
                accounts={activeAccounts}
                value={chosenAccount?.id ?? ''}
                onChange={v => {
                  setAccountId(v)
                  try { localStorage.setItem(LAST_ACCOUNT_KEY, v) } catch { /* private mode */ }
                }}
                none="No account"
                className="w-56"
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={e => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={e => {
              e.preventDefault()
              setDragging(false)
              const f = e.dataTransfer.files?.[0]
              if (f) loadFile(f)
            }}
            disabled={!existing}
            className={cn(
              'w-full h-64 rounded-lg border border-dashed flex flex-col items-center justify-center gap-2 transition-colors',
              dragging ? 'border-accent bg-accent/5' : 'border-border hover:border-border-strong hover:bg-surface-overlay/40',
            )}
          >
            <FileUp className="h-6 w-6 text-text-muted" />
            <span className="text-sm text-text-primary">Drop a CSV file here, or click to choose one</span>
            <span className="text-xs text-text-muted max-w-md">
              Columns are detected from the header. Each merchant is matched to your existing labels;
              whatever you correct here is remembered for the next import.
            </span>
          </button>
        </div>
      ) : (
        <>
          {/* Summary & filters */}
          <div className="flex items-center gap-2 px-4 sm:px-6 py-3 border-b border-border text-xs">
            <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
              {([
                ['all', `All merchants · ${groups.length}`],
                ['review', `Needs review · ${stats.review}`],
                ['skipped', `Skipped · ${stats.skipped}`],
              ] as [Filter, string][]).map(([f, text]) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'px-2.5 py-1 rounded font-medium transition-colors',
                    filter === f ? 'bg-surface-overlay text-text-primary' : 'text-text-muted hover:text-text-secondary',
                  )}
                >
                  {text}
                </button>
              ))}
            </div>
            <span className="text-text-muted ml-auto">
              {stats.duplicates > 0 && `${stats.duplicates} already in Aerarium, unchecked · `}
              Edits apply to every transaction of a merchant
            </span>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-sm border-collapse">
              <thead className="sticky top-0 bg-surface z-10">
                <tr className="border-b border-border text-xs text-text-muted">
                  <th className="w-16" />
                  <th className="px-3 py-2.5 text-left font-medium">Bank label</th>
                  <th className="px-3 py-2.5 text-left font-medium w-72">Label</th>
                  <th className="px-3 py-2.5 text-left font-medium">Categories</th>
                  <th className="px-3 py-2.5 text-right font-medium w-28">Amount</th>
                  <th className="px-4 py-2.5 text-left font-medium w-28">Source</th>
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr><td colSpan={6} className="text-center py-16 text-text-muted text-sm">Nothing here</td></tr>
                )}
                {visible.map(g => {
                  const included = g.rows.filter(r => r.include)
                  const total = included.reduce((s, r) => s + (r.type === 'income' ? r.amount : -r.amount), 0)
                  const badge = SOURCE_BADGE[g.edited ? 'edited' : g.source]
                  const checked = included.length === 0 ? false : included.length === g.rows.length ? true : 'indeterminate'
                  return (
                    <GroupRows
                      key={g.key}
                      group={g}
                      checked={checked}
                      total={total}
                      badge={badge}
                      review={isReview(g)}
                      currency={settings.currency}
                      knownCategories={knownCategories}
                      onToggleOpen={() => patchGroup(g.key, x => ({ open: !x.open }))}
                      onToggle={() => toggleGroup(g.key)}
                      onToggleRow={uid => toggleRow(g.key, uid)}
                      onLabel={v => setLabel(g.key, v)}
                      onCategories={v => setCategories(g.key, v)}
                    />
                  )
                })}
              </tbody>
            </table>
            <datalist id="import-labels">
              {knownLabels.map(l => <option key={l} value={l} />)}
            </datalist>
            <datalist id="import-categories">
              {knownCategories.map(c => <option key={c} value={c} />)}
            </datalist>
          </div>

          <div className="px-4 sm:px-6 py-3 border-t border-border flex flex-wrap items-center gap-3">
            <span className="text-xs text-text-muted flex-1">
              {stats.include} transaction{stats.include !== 1 ? 's' : ''} selected
              {stats.review > 0 && (
                <span className="text-warning"> · {stats.review} merchant{stats.review !== 1 ? 's' : ''} to check</span>
              )}
            </span>
            <Button variant="ghost" onClick={() => navigate('/transactions')}>Cancel</Button>
            <Button onClick={handleImport} disabled={saving || stats.include === 0}>
              {saving ? 'Importing…' : `Import ${stats.include}`}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

interface GroupRowsProps {
  group: Group
  checked: boolean | 'indeterminate'
  total: number
  badge: (typeof SOURCE_BADGE)[keyof typeof SOURCE_BADGE]
  review: boolean
  currency: string
  knownCategories: string[]
  onToggleOpen: () => void
  onToggle: () => void
  onToggleRow: (uid: string) => void
  onLabel: (v: string) => void
  onCategories: (v: string[]) => void
}

function GroupRows({
  group: g, checked, total, badge, review, currency, knownCategories,
  onToggleOpen, onToggle, onToggleRow, onLabel, onCategories,
}: GroupRowsProps) {
  const off = checked === false
  return (
    <>
      <tr className={cn('border-b border-border/50 align-top', review && 'bg-warning/[0.04]')}>
        <td className="pl-3 pr-1 py-2.5">
          <div className="flex items-center gap-1.5 h-8">
            <button
              type="button"
              onClick={onToggleOpen}
              className="text-text-muted hover:text-text-primary"
              title={g.open ? 'Hide transactions' : 'Show transactions'}
            >
              <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', g.open && 'rotate-90')} />
            </button>
            <Checkbox checked={checked} onCheckedChange={onToggle} />
          </div>
        </td>
        <td className={cn('px-3 py-2.5', off && 'opacity-50')}>
          <button type="button" onClick={onToggleOpen} className="text-left">
            <div className="font-mono text-xs text-text-primary leading-5">
              {g.bankLabel}
              <span className="ml-1.5 text-text-muted">×{g.rows.length}</span>
            </div>
            {g.bankCategory && <div className="text-2xs text-text-muted">{g.bankCategory}</div>}
          </button>
        </td>
        <td className={cn('px-3 py-2', off && 'opacity-50')}>
          <Input
            value={g.label}
            list="import-labels"
            onChange={e => onLabel(e.target.value)}
            className="h-8"
          />
        </td>
        <td className={cn('px-3 py-2', off && 'opacity-50')}>
          <CategoryEditor value={g.categories} known={knownCategories} onChange={onCategories} />
        </td>
        <td className={cn('px-3 py-2.5 text-right font-mono tabular-nums leading-8', off && 'opacity-50')}>
          <span className={total >= 0 ? 'text-income' : 'text-expense'}>
            {total >= 0 ? '+' : '-'}{formatCurrency(Math.abs(total), currency)}
          </span>
        </td>
        <td className="px-4 py-2.5">
          <span
            title={badge.title}
            className={cn('inline-flex items-center rounded px-1.5 py-0.5 mt-1.5 text-2xs font-medium', badge.className)}
          >
            {badge.text}
          </span>
        </td>
      </tr>
      {g.open && g.rows.map(r => (
        <tr key={r.uid} className="border-b border-border/30 bg-surface-overlay/30 text-xs">
          <td className="pl-9 pr-1 py-1.5">
            <Checkbox checked={r.include} onCheckedChange={() => onToggleRow(r.uid)} />
          </td>
          <td className={cn('px-3 py-1.5 text-text-secondary', !r.include && 'opacity-50')} colSpan={2}>
            <span className="tabular-nums text-text-muted mr-3">{formatDate(r.date)}</span>
            <span className="font-mono">{r.rawLabel || r.bankLabel}</span>
          </td>
          <td className="px-3 py-1.5 text-text-muted">
            {r.status !== 'new' && (
              <>
                <span className={r.status === 'internal' ? '' : 'text-warning'}>{STATUS_TEXT[r.status]}</span>
                {r.duplicateOf && r.status !== 'internal' && (
                  <span> of “{r.duplicateOf.label}”, {formatDate(r.duplicateOf.date)}</span>
                )}
              </>
            )}
          </td>
          <td className={cn('px-3 py-1.5 text-right font-mono tabular-nums', !r.include && 'opacity-50')}>
            <span className={r.type === 'income' ? 'text-income' : 'text-expense'}>
              {r.type === 'income' ? '+' : '-'}{formatCurrency(r.amount, currency)}
            </span>
          </td>
          <td />
        </tr>
      ))}
    </>
  )
}

function CategoryEditor({ value, known, onChange }: { value: string[]; known: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('')

  function add(raw: string) {
    const cat = known.find(k => k.toLowerCase() === raw.trim().toLowerCase()) ?? raw.trim()
    if (cat && !value.includes(cat)) onChange([...value, cat])
    setDraft('')
  }

  return (
    <div className="flex flex-wrap items-center gap-1 min-h-8">
      <CategoryChips value={value} onChange={onChange} />
      <div className="relative">
        <Plus className="absolute left-1.5 top-1/2 -translate-y-1/2 h-3 w-3 text-text-muted pointer-events-none" />
        <input
          value={draft}
          list="import-categories"
          placeholder="Add"
          onChange={e => {
            const v = e.target.value
            // A datalist pick arrives as a plain Event (Chromium) or an InputEvent of type
            // insertReplacementText (Firefox); typing is insertText, so "Bank fees" can
            // still be typed past the known category "Bank".
            const native = e.nativeEvent
            const picked = !(native instanceof InputEvent) || native.inputType === 'insertReplacementText'
            if (picked && known.includes(v)) {
              if (!value.includes(v)) onChange([...value, v])
              setDraft('')
            } else setDraft(v)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); add(draft) }
            else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => draft.trim() && add(draft)}
          className="h-6 w-24 rounded border border-transparent bg-transparent pl-5 pr-1 text-xs text-text-primary placeholder:text-text-muted hover:border-border focus:border-border focus:outline-none"
        />
      </div>
    </div>
  )
}
