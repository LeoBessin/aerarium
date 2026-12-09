import { v4 as uuid } from 'uuid'
import type { AerariumData, RecurringRule, Transaction } from '../../src/types/index.js'
import { MAX_CATCH_UP, occurrencesBetween } from '../../src/lib/recurring.js'
import { localDay } from './store.js'

/**
 * Create the transactions of every recurring rule whose date has come, in
 * `data` (the caller saves it when something was created).
 *
 * Each rule remembers the last occurrence it created (lastCreated), and only
 * later ones are made: deleting a created transaction doesn't bring it back,
 * and editing a rule changes future occurrences only. A transaction already
 * linked to the rule on that date is never created twice.
 *
 * "Today" is the server's local date, so set TZ to your time zone (see README)
 * for occurrences to appear at your midnight rather than UTC's.
 */
export function catchUpRecurring(data: AerariumData, today = localDay()): Transaction[] {
  const created: Transaction[] = []
  for (const rule of data.recurring) {
    if (rule.paused) continue
    const after = rule.lastCreated ?? null
    const dates = occurrencesBetween(rule, after, today, MAX_CATCH_UP)
    if (!dates.length) continue
    const existing = new Set(data.transactions.filter(t => t.recurringId === rule.id).map(t => t.date))
    for (const date of dates) {
      if (existing.has(date)) continue
      created.push(fromRule(rule, date))
    }
    rule.lastCreated = dates[dates.length - 1]
  }
  data.transactions.push(...created)
  return created
}

function fromRule(rule: RecurringRule, date: string): Transaction {
  return {
    id: uuid(),
    label: rule.label,
    amount: rule.amount,
    type: rule.type,
    date,
    categories: [...rule.categories],
    recurringId: rule.id,
    ...(rule.accountId ? { accountId: rule.accountId } : {}),
  }
}
