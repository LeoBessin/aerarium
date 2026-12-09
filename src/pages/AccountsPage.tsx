import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ArrowRightLeft, Pencil, Plus, Trash2, Wallet } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAccounts } from '@/hooks/useAccounts'
import { useTransactions } from '@/hooks/useTransactions'
import { useSettings } from '@/hooks/useSettings'
import { useTheme } from '@/hooks/useTheme'
import { Button } from '@/components/ui/button'
import { AccountDialog, TransferDialog, type TransferDraft } from '@/components/accounts/AccountDialogs'
import { balanceHistory, balances } from '@/lib/accounts'
import { chartColors } from '@/lib/theme'
import { filtersToParams, NO_FILTERS, NO_ACCOUNT } from '@/lib/transactionFilters'
import { notify } from '@/lib/toast'
import { cn, formatCurrency, formatDate, isoToday } from '@/lib/utils'
import type { Account, Transfer } from '@/types'

const accountLink = (id: string) => `/transactions?${filtersToParams({ ...NO_FILTERS, accounts: [id] })}`

export default function AccountsPage() {
  const {
    accounts, transfers, loading,
    createAccount, updateAccount, removeAccount, createTransfer, updateTransfer, removeTransfer,
  } = useAccounts()
  const { transactions } = useTransactions()
  const { settings } = useSettings()
  const c = chartColors(useTheme().resolved)
  const money = (n: number) => formatCurrency(n, settings.currency)
  const today = isoToday()

  const [editingAccount, setEditingAccount] = useState<Account | 'new' | null>(null)
  const [editingTransfer, setEditingTransfer] = useState<Transfer | 'new' | null>(null)

  const list = useMemo(() => balances(accounts, transactions, transfers, today), [accounts, transactions, transfers, today])
  const total = list.reduce((s, b) => s + b.balance, 0)
  const history = useMemo(
    () => balanceHistory(accounts, transactions, transfers, new Date(), new Date()),
    [accounts, transactions, transfers, today],
  )
  const unassigned = useMemo(() => transactions.filter(t => !t.accountId).length, [transactions])
  const sortedTransfers = useMemo(() => [...transfers].sort((a, b) => b.date.localeCompare(a.date)), [transfers])
  const active = accounts.filter(a => !a.archived)
  const name = (id: string) => accounts.find(a => a.id === id)?.name ?? 'Deleted account'
  const color = (id: string) => accounts.find(a => a.id === id)?.color ?? 'transparent'
  const usage = (id: string) =>
    transactions.filter(t => t.accountId === id).length + transfers.filter(t => t.fromAccountId === id || t.toAccountId === id).length

  // Editing an old transfer may involve an archived account: keep it offered
  const transferAccounts = (t: Transfer | null) =>
    accounts.filter(a => !a.archived || (t && (a.id === t.fromAccountId || a.id === t.toAccountId)))

  async function saveTransfer(input: TransferDraft) {
    if (editingTransfer && editingTransfer !== 'new') {
      // An emptied note is sent as '' so it's cleared rather than kept
      await updateTransfer(editingTransfer.id, { ...input, label: input.label ?? '' })
    } else {
      await createTransfer(input)
    }
  }

  const editing = editingAccount === 'new' ? null : editingAccount

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 sm:px-6 py-4 border-b border-border flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-40">
          <h1 className="text-sm font-semibold text-text-primary">Accounts</h1>
          <p className="text-xs text-text-muted mt-0.5">
            {accounts.length ? <>Total balance <span className="text-text-primary tabular-nums">{money(total)}</span></> : 'Track the balance of each account'}
          </p>
        </div>
        {active.length >= 2 && (
          <Button variant="outline" size="sm" onClick={() => setEditingTransfer('new')}>
            <ArrowRightLeft className="h-3.5 w-3.5" />
            New transfer
          </Button>
        )}
        <Button size="sm" onClick={() => setEditingAccount('new')}>
          <Plus className="h-3.5 w-3.5" />
          New account
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-8 max-w-4xl w-full">
        {!loading && accounts.length === 0 && (
          <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-2">
            <Wallet className="h-6 w-6 mx-auto text-text-muted" aria-hidden />
            <p className="text-sm text-text-primary">No accounts yet</p>
            <p className="text-xs text-text-muted max-w-sm mx-auto">
              Add your bank accounts, savings or cash to see their balances. Money moved between them is recorded
              as a transfer, which never counts as income or spending.
            </p>
          </div>
        )}

        {unassigned > 0 && accounts.length > 0 && (
          <p className="text-xs text-text-muted rounded-md bg-surface-overlay/60 px-3 py-2">
            {unassigned} transaction{unassigned === 1 ? ' isn\'t' : 's aren\'t'} in any account, so they don't count toward balances.{' '}
            <Link className="text-accent underline" to={`/transactions?${filtersToParams({ ...NO_FILTERS, accounts: [NO_ACCOUNT] })}`}>
              Show them
            </Link>
            {' '}and use “Move to account” on a selection.
          </p>
        )}

        {list.length > 0 && (
          <ul className="grid gap-3 sm:grid-cols-2">
            {list.map(({ account, balance }) => (
              <li key={account.id} className={cn('rounded-lg border border-border bg-surface p-4 space-y-2', account.archived && 'opacity-60')}>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: account.color }} aria-hidden />
                  <h2 className="text-sm text-text-primary flex-1 truncate">{account.name}</h2>
                  {account.archived && <span className="text-2xs text-text-muted">Archived</span>}
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingAccount(account)} aria-label={`Edit ${account.name}`}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <div className={cn('text-xl font-semibold tabular-nums', balance < 0 ? 'text-expense' : 'text-text-primary')}>{money(balance)}</div>
                <div className="flex items-center justify-between text-2xs text-text-muted">
                  <span>Opening balance {money(account.openingBalance)}</span>
                  <Link to={accountLink(account.id)} className="text-accent hover:underline">Transactions</Link>
                </div>
              </li>
            ))}
          </ul>
        )}

        {history.length > 1 && accounts.length > 0 && (
          <section className="space-y-3" aria-labelledby="balance-history">
            <h2 id="balance-history" className="text-xs font-semibold text-text-muted uppercase tracking-wider">Total balance, end of each month</h2>
            <div className="h-48" role="img" aria-label={`Total balance over the last ${history.length} months, from ${money(history[0].value)} to ${money(history[history.length - 1].value)}`}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history} margin={{ left: 8, right: 8, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={c.grid} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: c.axis }} />
                  <YAxis tick={{ fontSize: 11, fill: c.axis }} tickFormatter={v => formatCurrency(v, settings.currency)} width={80} />
                  <Tooltip
                    formatter={(v: number) => [money(v), 'Balance']}
                    contentStyle={{ background: 'rgb(var(--surface-raised))', border: '1px solid rgb(var(--border))', borderRadius: 6, fontSize: 12 }}
                    labelStyle={{ color: c.axis }}
                    itemStyle={{ color: 'rgb(var(--text-primary))' }}
                  />
                  <Area type="monotone" dataKey="value" stroke={c.accent} fill={c.accent} fillOpacity={0.15} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {accounts.length > 0 && (
          <section className="space-y-3" aria-labelledby="transfers">
            <h2 id="transfers" className="text-xs font-semibold text-text-muted uppercase tracking-wider">Transfers</h2>
            {sortedTransfers.length === 0 ? (
              <p className="text-xs text-text-muted">
                No transfers yet. Record one with “New transfer”, or turn an imported expense into one from the transactions table.
              </p>
            ) : (
              <ul className="rounded-md border border-border divide-y divide-border">
                {sortedTransfers.map(t => (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                    <span className="text-xs text-text-muted w-24 shrink-0">{formatDate(t.date)}</span>
                    <span className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color(t.fromAccountId) }} aria-hidden />
                      <span className="truncate">{name(t.fromAccountId)}</span>
                      <ArrowRight className="h-3 w-3 text-text-muted shrink-0" aria-label="to" />
                      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color(t.toAccountId) }} aria-hidden />
                      <span className="truncate">{name(t.toAccountId)}</span>
                      {t.label && <span className="text-xs text-text-muted truncate">· {t.label}</span>}
                    </span>
                    <span className="tabular-nums text-text-primary">{money(t.amount)}</span>
                    <span className="flex">
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingTransfer(t)} aria-label={`Edit the transfer of ${formatDate(t.date)}`}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => removeTransfer(t)} aria-label={`Delete the transfer of ${formatDate(t.date)}`}>
                        <Trash2 className="h-3.5 w-3.5 text-text-muted hover:text-danger" />
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <AccountDialog
        open={editingAccount !== null}
        onOpenChange={o => !o && setEditingAccount(null)}
        account={editing}
        onSave={input => (editing ? updateAccount(editing.id, input) : createAccount(input))}
        onDelete={editing ? () => {
          const used = usage(editing.id)
          if (used) {
            notify({ title: `“${editing.name}” has ${used} transaction${used === 1 ? '' : 's'} or transfers. Archive it instead, or move them first.`, variant: 'error' })
            return
          }
          setEditingAccount(null)
          removeAccount(editing)
        } : undefined}
      />

      <TransferDialog
        open={editingTransfer !== null}
        onOpenChange={o => !o && setEditingTransfer(null)}
        accounts={transferAccounts(editingTransfer === 'new' ? null : editingTransfer)}
        initial={editingTransfer && editingTransfer !== 'new'
          ? { key: editingTransfer.id, ...editingTransfer }
          : { key: 'new', fromAccountId: active[0]?.id, toAccountId: active[1]?.id }}
        title={editingTransfer === 'new' ? 'New transfer' : 'Edit transfer'}
        onSave={saveTransfer}
      />
    </div>
  )
}
