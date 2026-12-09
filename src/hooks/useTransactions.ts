import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api'
import { deleteWithUndo, isPendingDelete } from '@/lib/toast'
import type { Transaction } from '@/types'

export function useTransactions() {
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const list = await api.transactions.list()
      setTransactions(list.filter(t => !isPendingDelete(t.id)))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const create = useCallback(async (tx: Omit<Transaction, 'id'>) => {
    const created = await api.transactions.create(tx)
    setTransactions(prev => [created, ...prev])
    return created
  }, [])

  const update = useCallback(async (id: string, tx: Partial<Transaction>) => {
    const updated = await api.transactions.update(id, tx)
    setTransactions(prev => prev.map(t => t.id === id ? updated : t))
    return updated
  }, [])

  /** Hide the transactions now; they're deleted on the server unless Undo is clicked. */
  const remove = useCallback((txs: Transaction[]) => {
    if (!txs.length) return
    const ids = new Set(txs.map(t => t.id))
    deleteWithUndo({
      title: txs.length === 1 ? `Deleted “${txs[0].label}”` : `Deleted ${txs.length} transactions`,
      ids: [...ids],
      hide: () => setTransactions(prev => prev.filter(t => !ids.has(t.id))),
      restore: () => setTransactions(prev => [...prev.filter(t => !ids.has(t.id)), ...txs]),
      commit: () => txs.length === 1
        ? api.transactions.delete(txs[0].id)
        : api.transactions.bulkDelete([...ids]),
    })
  }, [])

  return { transactions, loading, error, create, update, remove, reload: load }
}
