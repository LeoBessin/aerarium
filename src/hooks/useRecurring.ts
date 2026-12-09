import { useState, useEffect, useCallback } from 'react'
import { api, type RecurringInput } from '@/lib/api'
import { deleteWithUndo, isPendingDelete } from '@/lib/toast'
import type { RecurringRule } from '@/types'

export function useRecurring() {
  const [rules, setRules] = useState<RecurringRule[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const list = await api.recurring.list()
      setRules(list.filter(r => !isPendingDelete(r.id)))
    } catch {
      // A lost session locks the app (lib/api); anything else leaves the list empty
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  /** Returns how many occurrences were already due and got created. */
  const create = useCallback(async (input: RecurringInput) => {
    const { rule, created } = await api.recurring.create(input)
    setRules(prev => [...prev, rule])
    return created
  }, [])

  const update = useCallback(async (id: string, input: Partial<RecurringInput>) => {
    const { rule, created } = await api.recurring.update(id, input)
    setRules(prev => prev.map(r => (r.id === id ? rule : r)))
    return created
  }, [])

  /** Hide the rule now; deleted on the server unless Undo is clicked. The
   *  transactions it already created are kept. */
  const remove = useCallback((rule: RecurringRule) => {
    deleteWithUndo({
      title: `Stopped “${rule.label}”. Past transactions are kept.`,
      ids: [rule.id],
      hide: () => setRules(prev => prev.filter(r => r.id !== rule.id)),
      restore: () => setRules(prev => [...prev.filter(r => r.id !== rule.id), rule]),
      commit: () => api.recurring.delete(rule.id),
    })
  }, [])

  return { rules, loading, create, update, remove, reload: load }
}
