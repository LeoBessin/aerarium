import { useState, useEffect, useCallback } from 'react'
import { api } from '@/lib/api'
import { deleteWithUndo, isPendingDelete } from '@/lib/toast'
import type { Period } from '@/types'

export function usePeriods() {
  const [periods, setPeriods] = useState<Period[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const list = await api.periods.list()
      setPeriods(list.filter(p => !isPendingDelete(p.id)))
    } catch {
      // A lost session locks the app (lib/api); anything else leaves the list empty
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const create = useCallback(async (p: Omit<Period, 'id'>) => {
    const created = await api.periods.create(p)
    setPeriods(prev => [...prev, created])
    return created
  }, [])

  const update = useCallback(async (id: string, p: Partial<Period>) => {
    const updated = await api.periods.update(id, p)
    setPeriods(prev => prev.map(x => x.id === id ? updated : x))
    return updated
  }, [])

  /** Hide the period now; it's deleted on the server unless Undo is clicked. Undo
   *  keeps its id, so a dashboard card set to this period still finds it. */
  const remove = useCallback((period: Period) => {
    deleteWithUndo({
      title: `Deleted period “${period.label}”`,
      ids: [period.id],
      hide: () => setPeriods(prev => prev.filter(x => x.id !== period.id)),
      restore: () => setPeriods(prev => [...prev.filter(x => x.id !== period.id), period]),
      commit: () => api.periods.delete(period.id),
    })
  }, [])

  return { periods, loading, create, update, remove, reload: load }
}
