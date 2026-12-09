import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api'
import { deleteWithUndo, isPendingDelete } from '@/lib/toast'
import type { Account, Transfer } from '@/types'

/** Accounts and the transfers between them. */
export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const [a, t] = await Promise.all([api.accounts.list(), api.transfers.list()])
      setAccounts(a.filter(x => !isPendingDelete(x.id)))
      setTransfers(t.filter(x => !isPendingDelete(x.id)))
    } catch {
      // A lost session locks the app (lib/api); anything else leaves the lists empty
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const createAccount = useCallback(async (a: Omit<Account, 'id'>) => {
    const created = await api.accounts.create(a)
    setAccounts(prev => [...prev, created])
    return created
  }, [])

  const updateAccount = useCallback(async (id: string, a: Partial<Account>) => {
    const updated = await api.accounts.update(id, a)
    setAccounts(prev => prev.map(x => (x.id === id ? updated : x)))
    return updated
  }, [])

  /** Only an account with no transactions or transfers; the server refuses otherwise. */
  const removeAccount = useCallback((account: Account) => {
    deleteWithUndo({
      title: `Deleted the account “${account.name}”`,
      ids: [account.id],
      hide: () => setAccounts(prev => prev.filter(x => x.id !== account.id)),
      restore: () => setAccounts(prev => [...prev.filter(x => x.id !== account.id), account]),
      commit: () => api.accounts.delete(account.id),
    })
  }, [])

  const createTransfer = useCallback(async (t: Omit<Transfer, 'id'> & { replaceTransactionId?: string }) => {
    const created = await api.transfers.create(t)
    setTransfers(prev => [...prev, created])
    return created
  }, [])

  const updateTransfer = useCallback(async (id: string, t: Partial<Transfer>) => {
    const updated = await api.transfers.update(id, t)
    setTransfers(prev => prev.map(x => (x.id === id ? updated : x)))
    return updated
  }, [])

  const removeTransfer = useCallback((transfer: Transfer) => {
    deleteWithUndo({
      title: 'Deleted the transfer',
      ids: [transfer.id],
      hide: () => setTransfers(prev => prev.filter(x => x.id !== transfer.id)),
      restore: () => setTransfers(prev => [...prev.filter(x => x.id !== transfer.id), transfer]),
      commit: () => api.transfers.delete(transfer.id),
    })
  }, [])

  return {
    accounts, transfers, loading, reload: load,
    createAccount, updateAccount, removeAccount,
    createTransfer, updateTransfer, removeTransfer,
  }
}
