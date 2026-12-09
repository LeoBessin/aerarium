import { useState, useMemo, useEffect, useRef } from 'react'
import {
  format, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  addDays, addMonths, subMonths, isSameMonth, isSameDay, parseISO,
  isWithinInterval, eachDayOfInterval
} from 'date-fns'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { usePeriods } from '@/hooks/usePeriods'
import { Button } from '@/components/ui/button'
import { PeriodModal } from './PeriodModal'
import { cn } from '@/lib/utils'
import type { Period } from '@/types'

export function CalendarView() {
  const { periods, create, update, remove } = usePeriods()
  const [current, setCurrent] = useState(new Date())
  const [selected, setSelected] = useState<Date | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingPeriod, setEditingPeriod] = useState<Period | null>(null)
  const [dragStart, setDragStart] = useState<Date | null>(null)
  const [dragEnd, setDragEnd] = useState<Date | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  /** The day that takes keyboard focus in the grid (one tab stop for the whole month). */
  const [focusDay, setFocusDay] = useState<Date>(new Date())
  const gridRef = useRef<HTMLDivElement>(null)

  // Arrow keys move focus to the new day once it's rendered
  useEffect(() => {
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-day="${format(focusDay, 'yyyy-MM-dd')}"]`)
    if (el && gridRef.current?.contains(document.activeElement)) el.focus()
  }, [focusDay, current])

  const monthStart = startOfMonth(current)
  const monthEnd = endOfMonth(current)
  const calStart = startOfWeek(monthStart, { weekStartsOn: 1 })
  const calEnd = endOfWeek(monthEnd, { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: calStart, end: calEnd })

  // Periods that overlap with visible range
  const visiblePeriods = useMemo(() =>
    periods.filter(p => {
      const start = parseISO(p.startDate)
      const end = parseISO(p.endDate)
      return start <= calEnd && end >= calStart
    }),
    [periods, calStart, calEnd]
  )

  const legend = useMemo(() => {
    const groups = new Map<string, { label: string; color: string; periods: Period[] }>()
    periods.forEach(p => {
      const g = groups.get(p.label)
      if (g) g.periods.push(p)
      else groups.set(p.label, { label: p.label, color: p.color, periods: [p] })
    })
    return [...groups.values()]
  }, [periods])

  // Move the calendar to the occurrence closest to the month being viewed
  function jumpTo(group: Period[]) {
    const ref = startOfMonth(current).getTime()
    const nearest = group.reduce((best, p) => {
      const d = Math.abs(parseISO(p.startDate).getTime() - ref)
      return d < best.d ? { p, d } : best
    }, { p: group[0], d: Infinity }).p
    setCurrent(parseISO(nearest.startDate))
  }

  function getPeriodsForDay(day: Date) {
    return visiblePeriods.filter(p => {
      const start = parseISO(p.startDate)
      const end = parseISO(p.endDate)
      return isWithinInterval(day, { start, end })
    })
  }

  /** Open the new-period dialog for a range (or one day). */
  function openNew(start: Date, end: Date) {
    setEditingPeriod(null)
    setDragStart(start < end ? start : end)
    setDragEnd(start < end ? end : start)
    setModalOpen(true)
  }

  // Pointer events cover mouse, pen and touch. With a mouse or pen you drag
  // across days to pick a range; a touch is a tap on one day, so swiping
  // still scrolls the page (the dialog lets you change the end date).
  function handleDayPointerDown(day: Date, e: React.PointerEvent) {
    if (e.button !== 0) return
    if (e.pointerType === 'touch') return
    setDragStart(day)
    setDragEnd(day)
    setIsDragging(true)
  }

  function handleDayPointerEnter(day: Date) {
    if (isDragging) setDragEnd(day)
  }

  function handleDayPointerUp(day: Date, e: React.PointerEvent) {
    if (e.pointerType === 'touch') {
      openNew(day, day)
      return
    }
    setIsDragging(false)
    if (dragStart) openNew(dragStart, day)
  }

  /** Keyboard: Enter or Space on a day starts a period there; arrows move between days. */
  function handleDayKeyDown(day: Date, e: React.KeyboardEvent) {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      openNew(day, day)
    } else if (e.key in moves) {
      e.preventDefault()
      const next = addDays(day, moves[e.key])
      if (!isSameMonth(next, current)) setCurrent(startOfMonth(next))
      setFocusDay(next)
    }
  }

  function openEdit(p: Period, e: React.SyntheticEvent) {
    e.stopPropagation()
    setEditingPeriod(p)
    setModalOpen(true)
  }

  function inDragRange(day: Date) {
    if (!isDragging || !dragStart || !dragEnd) return false
    const s = dragStart < dragEnd ? dragStart : dragEnd
    const e = dragStart < dragEnd ? dragEnd : dragStart
    return isWithinInterval(day, { start: s, end: e })
  }

  return (
    <div className="flex flex-col h-full select-none" onPointerLeave={() => setIsDragging(false)}>
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 px-4 sm:px-6 py-3 sm:py-4 border-b border-border">
        <h2 className="text-sm font-semibold text-text-primary flex-1" aria-live="polite">
          {format(current, 'MMMM yyyy')}
        </h2>
        <Button variant="ghost" size="icon" onClick={() => setCurrent(d => subMonths(d, 1))} aria-label="Previous month">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setCurrent(new Date())}>
          Today
        </Button>
        <Button variant="ghost" size="icon" onClick={() => setCurrent(d => addMonths(d, 1))} aria-label="Next month">
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button size="sm" onClick={() => { setEditingPeriod(null); setDragStart(null); setDragEnd(null); setModalOpen(true) }}>
          <Plus className="h-3.5 w-3.5" />
          New period
        </Button>
      </div>

      {/* Day headers */}
      <div className="grid grid-cols-7 border-b border-border" aria-hidden>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => (
          <div key={d} className="py-2 text-center text-xs font-medium text-text-muted">
            <span className="sm:hidden">{d[0]}</span>
            <span className="hidden sm:inline">{d}</span>
          </div>
        ))}
      </div>

      {/* Grid */}
      <div
        ref={gridRef}
        className="flex-1 grid grid-cols-7 auto-rows-fr"
        onPointerUp={() => setIsDragging(false)}
        role="group"
        aria-label="Days. Press Enter on a day to add a period from it; arrow keys move between days."
      >
        {days.map((day, idx) => {
          const dayPeriods = getPeriodsForDay(day)
          const isToday = isSameDay(day, new Date())
          const isCurrentMonth = isSameMonth(day, current)
          const inDrag = inDragRange(day)
          const iso = format(day, 'yyyy-MM-dd')
          const focusable = isSameDay(day, isSameMonth(focusDay, current) ? focusDay : monthStart)

          return (
            <div
              key={idx}
              data-day={iso}
              tabIndex={focusable ? 0 : -1}
              aria-label={`${format(day, 'EEEE d MMMM')}${dayPeriods.length ? `, ${dayPeriods.map(p => p.label).join(', ')}` : ''}`}
              className={cn(
                'min-h-[64px] sm:min-h-[100px] p-1 sm:p-1.5 border-b border-r border-border/50 cursor-pointer relative',
                !isCurrentMonth && 'opacity-40',
                inDrag && 'bg-accent/5',
                'hover:bg-surface-overlay/50 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent'
              )}
              onPointerDown={e => handleDayPointerDown(day, e)}
              onPointerEnter={() => handleDayPointerEnter(day)}
              onPointerUp={e => handleDayPointerUp(day, e)}
              onKeyDown={e => handleDayKeyDown(day, e)}
              onFocus={() => { if (!isSameDay(day, focusDay)) setFocusDay(day) }}
            >
              <span className={cn(
                'text-xs font-medium inline-flex h-5 w-5 items-center justify-center rounded-full',
                isToday
                  ? 'bg-accent text-white'
                  : 'text-text-secondary'
              )}>
                {format(day, 'd')}
              </span>

              {/* Period bands */}
              <div className="mt-1 space-y-0.5">
                {dayPeriods.map(p => {
                  const start = parseISO(p.startDate)
                  const end = parseISO(p.endDate)
                  const isStart = isSameDay(day, start)
                  const isEnd = isSameDay(day, end)
                  // One focusable band per period on screen: its first visible day
                  const firstShown = isStart || isSameDay(day, calStart) || (day.getDay() === 1 && start < day)
                  return (
                    <button
                      type="button"
                      key={p.id}
                      tabIndex={isStart || isSameDay(day, calStart) ? 0 : -1}
                      aria-hidden={!firstShown || undefined}
                      aria-label={`Edit period ${p.label}, ${format(start, 'd MMM')} to ${format(end, 'd MMM')}`}
                      onPointerDown={e => e.stopPropagation()}
                      onPointerUp={e => e.stopPropagation()}
                      onKeyDown={e => e.stopPropagation()}
                      onClick={(e) => openEdit(p, e)}
                      className={cn(
                        'chip-band w-full h-5 flex items-center px-1.5 text-2xs font-medium truncate cursor-pointer transition-all text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                        // brightening washes out a pale tint, so light mode darkens instead
                        'hover:brightness-95 dark:hover:brightness-110',
                        isStart && 'rounded-l-sm',
                        isEnd && 'rounded-r-sm',
                      )}
                      style={{
                        '--chip': p.color,
                        borderLeftWidth: isStart ? 2 : 0,
                        borderLeftColor: isStart ? p.color : undefined,
                        borderTopWidth: 1,
                        borderBottomWidth: 1,
                        borderRightWidth: isEnd ? 1 : 0,
                        marginLeft: isStart ? 0 : -6,
                        marginRight: isEnd ? 0 : -6,
                        paddingLeft: isStart ? 6 : 4,
                      } as React.CSSProperties}
                    >
                      {(isStart || firstShown) && p.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {/* Periods legend — one entry per label */}
      {legend.length > 0 && (
        <div className="px-6 py-3 border-t border-border flex flex-wrap gap-x-4 gap-y-2">
          {legend.map(g => (
            <button
              key={g.label}
              onClick={() => jumpTo(g.periods)}
              title={`Go to nearest "${g.label}" period`}
              className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary transition-colors"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: g.color }} />
              {g.label}
              {g.periods.length > 1 && (
                <span className="text-text-muted tabular-nums">{g.periods.length}</span>
              )}
            </button>
          ))}
        </div>
      )}

      <PeriodModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        period={editingPeriod}
        allPeriods={periods}
        defaultStart={dragStart ? format(dragStart, 'yyyy-MM-dd') : undefined}
        defaultEnd={dragEnd ? format(dragEnd, 'yyyy-MM-dd') : undefined}
        onSave={async (data) => {
          if (editingPeriod) await update(editingPeriod.id, data)
          else await create(data)
          setModalOpen(false)
        }}
        onDelete={editingPeriod ? async () => {
          remove(editingPeriod) // undoable from the toast
          setModalOpen(false)
        } : undefined}
      />
    </div>
  )
}
