/**
 * App-wide toasts, plus deletes you can undo. A module-level store (like
 * hooks/useTheme) so any hook or page can raise a toast without a provider;
 * components/ui/toaster renders it.
 */

export interface ToastItem {
  id: number
  title: string
  variant: 'default' | 'error'
  duration: number
  action?: { label: string; onClick: () => void }
  /** Runs once when the toast closes, however it closes (timeout, ×, swipe, action). */
  onClose?: () => void
}

let items: ToastItem[] = []
let nextId = 1
const listeners = new Set<() => void>()

function emit(next: ToastItem[]) {
  items = next
  listeners.forEach(l => l())
}

export function subscribeToasts(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getToasts() {
  return items
}

export function notify(t: Partial<Omit<ToastItem, 'id'>> & { title: string }): number {
  const id = nextId++
  emit([...items, { variant: 'default', duration: t.variant === 'error' ? 8000 : 5000, ...t, id }])
  return id
}

/** Called by the toaster when a toast has closed. */
export function closeToast(id: number) {
  const t = items.find(x => x.id === id)
  if (!t) return
  emit(items.filter(x => x.id !== id))
  t.onClose?.()
}

export function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback
}

// ── Undoable deletes ───────────────────────────────────────────────────────

/** Ids hidden on screen whose delete hasn't reached the server yet. Hooks drop
 *  them from what they load, so another page can't show them in the meantime. */
const pendingIds = new Set<string>()
export const isPendingDelete = (id: string) => pendingIds.has(id)

const unsettled = new Set<() => Promise<void>>()

/** Send every delete still waiting for its Undo window, and wait for them:
 *  signing out first, so none goes out later with someone else's session. */
export async function flushPendingDeletes(): Promise<void> {
  await Promise.all([...unsettled].map(f => f()))
}

/**
 * Hide items now and delete them on the server once the Undo toast closes.
 * Undo puts them back with their ids intact (nothing has been deleted yet).
 * If the server refuses, they come back and an error toast says why.
 *
 * Closing the tab inside the undo window sends the deletes on the way out, but
 * a browser may cancel them; the items then reappear on the next visit, which
 * is the safe way to fail.
 */
export function deleteWithUndo({ title, ids, hide, restore, commit }: {
  title: string
  ids: string[]
  hide: () => void
  restore: () => void
  commit: () => Promise<unknown>
}) {
  ids.forEach(id => pendingIds.add(id))
  hide()

  let settled = false
  const settle = async (undo: boolean) => {
    if (settled) return
    settled = true
    unsettled.delete(flush)
    if (undo) {
      ids.forEach(id => pendingIds.delete(id))
      restore()
      return
    }
    try {
      await commit()
    } catch (e) {
      restore()
      notify({ title: `Couldn't delete: ${errorMessage(e, 'server error')}`, variant: 'error' })
    } finally {
      ids.forEach(id => pendingIds.delete(id))
    }
  }
  const flush = () => settle(false)
  unsettled.add(flush)

  notify({
    title,
    duration: 6000,
    action: { label: 'Undo', onClick: () => { void settle(true) } },
    onClose: () => { void flush() },
  })
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { void flushPendingDeletes() })
}
