import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api'
import { deleteWithUndo, isPendingDelete } from '@/lib/toast'
import type { Budget } from '@/types'

export function useBudgets() {
  const [budgets, setBudgets] = useState<Budget[]>([])

  const load = useCallback(async () => {
    try {
      const list = await api.budgets.list()
      setBudgets(list.filter(b => !isPendingDelete(b.id)))
    } catch {
      // A lost session locks the app (lib/api); anything else leaves the list empty
    }
  }, [])

  useEffect(() => { load() }, [load])

  const create = useCallback(async (b: Omit<Budget, 'id'>) => {
    const created = await api.budgets.create(b)
    setBudgets(prev => [...prev, created])
    return created
  }, [])

  const update = useCallback(async (id: string, b: Partial<Budget>) => {
    const updated = await api.budgets.update(id, b)
    setBudgets(prev => prev.map(x => x.id === id ? updated : x))
    return updated
  }, [])

  /** Hide the budget now; it's deleted on the server unless Undo is clicked. */
  const remove = useCallback((budget: Budget) => {
    deleteWithUndo({
      title: `Deleted the ${budget.category} budget`,
      ids: [budget.id],
      hide: () => setBudgets(prev => prev.filter(x => x.id !== budget.id)),
      restore: () => setBudgets(prev => [...prev.filter(x => x.id !== budget.id), budget]),
      commit: () => api.budgets.delete(budget.id),
    })
  }, [])

  return { budgets, create, update, remove, reload: load }
}
