/**
 * Recurring transactions: when each occurrence falls, and which ones are due.
 *
 * Shared by the client (previews, "next on…") and the server (which creates
 * the transactions), and imported by the server at runtime, so this file has
 * no dependencies. Dates are yyyy-mm-dd calendar days; arithmetic is done in
 * UTC so no clock change can shift a day.
 */
import type { RecurringRule } from '../types/index.js'

/** A rule created with an old start date can't flood the data file. */
export const MAX_CATCH_UP = 500

type Schedule = Pick<RecurringRule, 'frequency' | 'interval' | 'startDate' | 'endDate'>

const toUtc = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m: m - 1, d }
}
const fromParts = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

/**
 * The n-th occurrence (0 = the start date). Months and years are counted from
 * the start date, not from the previous occurrence: a rule on the 31st falls
 * on the last day of shorter months and comes back to the 31st after, instead
 * of drifting to the 28th for good. 29 February falls on the 28th in other years.
 */
export function occurrence(rule: Schedule, n: number): string {
  const { y, m, d } = toUtc(rule.startDate)
  const step = n * Math.max(1, rule.interval)
  if (rule.frequency === 'weekly') return fromParts(y, m, d + 7 * step)
  const months = rule.frequency === 'monthly' ? step : 12 * step
  const ty = y + Math.floor((m + months) / 12)
  const tm = (m + months) % 12
  return fromParts(ty, tm, Math.min(d, daysInMonth(ty, tm)))
}

/**
 * Occurrence dates strictly after `after` (all of them from the start when
 * null) and up to `until` inclusive, never past the rule's end date, at most
 * `limit` of them.
 */
export function occurrencesBetween(rule: Schedule, after: string | null, until: string, limit = MAX_CATCH_UP): string[] {
  const last = rule.endDate && rule.endDate < until ? rule.endDate : until
  const dates: string[] = []
  for (let n = 0; dates.length < limit; n++) {
    const date = occurrence(rule, n)
    if (date > last) break
    if (!after || date > after) dates.push(date)
    if (n > 100_000) break // guard: a corrupt rule must not loop forever
  }
  return dates
}

/** The first occurrence strictly after `after`, or null when the rule has ended. */
export function nextOccurrence(rule: Schedule, after: string): string | null {
  for (let n = 0; n < 100_000; n++) {
    const date = occurrence(rule, n)
    if (rule.endDate && date > rule.endDate) return null
    if (date > after) return date
  }
  return null
}

/** The next occurrence that will be created for a rule, given what was created so far. */
export function upcoming(rule: RecurringRule): string | null {
  if (rule.paused) return null
  const after = rule.lastCreated ?? dayBefore(rule.startDate)
  return nextOccurrence(rule, after)
}

export function dayBefore(iso: string): string {
  const { y, m, d } = toUtc(iso)
  return fromParts(y, m, d - 1)
}

// ── Wording ────────────────────────────────────────────────────────────────

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

/** "Every month on the 5th", "Every 2 weeks on Monday", "Every year on 14 March". */
export function describeSchedule(rule: Schedule, locale = 'en-GB'): string {
  const { y, m, d } = toUtc(rule.startDate)
  const date = new Date(Date.UTC(y, m, d))
  const every = (unit: string) => (rule.interval > 1 ? `Every ${rule.interval} ${unit}s` : `Every ${unit}`)
  if (rule.frequency === 'weekly') {
    return `${every('week')} on ${date.toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' })}`
  }
  if (rule.frequency === 'monthly') {
    return `${every('month')} on the ${d >= 29 ? `${ordinal(d)} (or the last day)` : ordinal(d)}`
  }
  return `${every('year')} on ${date.toLocaleDateString(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' })}`
}
