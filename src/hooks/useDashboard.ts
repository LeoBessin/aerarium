import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '@/lib/api'
import { errorMessage, notify } from '@/lib/toast'
import type { DashboardCard } from '@/types'

export function useDashboard() {
  const [cards, setCards] = useState<DashboardCard[]>([])
  const [loading, setLoading] = useState(true)
  // The latest saved list, for an Undo that runs after other edits (a drag)
  const cardsRef = useRef<DashboardCard[]>([])
  cardsRef.current = cards

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setCards(await api.dashboard.get())
    } catch {
      // A lost session locks the app (lib/api); anything else shows the empty grid
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const save = useCallback(async (updated: DashboardCard[]) => {
    const saved = await api.dashboard.save(updated)
    setCards(saved)
    return saved
  }, [])

  const addCard = useCallback(async (card: DashboardCard) => {
    const updated = [...cards, card]
    return save(updated)
  }, [cards, save])

  /**
   * Cards are saved as one list, and the grid saves that list again whenever
   * the layout shifts (which removing a card does), so a removal can't wait
   * for an undo window the way other deletes do. It's saved at once, and Undo
   * saves the card back at its old position and size.
   */
  const removeCard = useCallback(async (id: string) => {
    const index = cards.findIndex(c => c.id === id)
    if (index === -1) return
    const card = cards[index]
    try {
      await save(cards.filter(c => c.id !== id))
    } catch (e) {
      notify({ title: `Couldn't remove the card: ${errorMessage(e, 'server error')}`, variant: 'error' })
      return
    }
    notify({
      title: `Removed “${card.title}”`,
      duration: 6000,
      action: {
        label: 'Undo',
        onClick: () => {
          const current = cardsRef.current.filter(c => c.id !== id)
          current.splice(Math.min(index, current.length), 0, card)
          save(current).catch(e =>
            notify({ title: `Couldn't restore the card: ${errorMessage(e, 'server error')}`, variant: 'error' }),
          )
        },
      },
    })
  }, [cards, save])

  const updateLayouts = useCallback(async (layouts: { id: string; layout: DashboardCard['layout'] }[]) => {
    const updated = cards.map(c => {
      const l = layouts.find(x => x.id === c.id)
      return l ? { ...c, layout: l.layout } : c
    })
    return save(updated)
  }, [cards, save])

  return { cards, loading, save, addCard, removeCard, updateLayouts, reload: load }
}
