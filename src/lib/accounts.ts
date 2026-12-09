/**
 * Account balances. An account's balance on a day is its opening balance,
 * plus its income, minus its expenses, plus transfers in, minus transfers out,
 * up to and including that day. Transactions without an account don't count
 * toward any balance. Pure functions.
 */
import { endOfMonth, format, isAfter, startOfMonth, subMonths } from 'date-fns'
import type { Account, Transaction, Transfer } from '@/types'
import { roundCents } from '@/lib/money'

const iso = (d: Date) => format(d, 'yyyy-MM-dd')

/** What moves an account's balance, as signed amounts by date. */
function movements(account: Account, transactions: Transaction[], transfers: Transfer[]) {
  const list: { date: string; amount: number }[] = []
  for (const t of transactions) {
    if (t.accountId === account.id) list.push({ date: t.date, amount: t.type === 'income' ? t.amount : -t.amount })
  }
  for (const t of transfers) {
    if (t.fromAccountId === account.id) list.push({ date: t.date, amount: -t.amount })
    if (t.toAccountId === account.id) list.push({ date: t.date, amount: t.amount })
  }
  return list
}

/** Balance at the end of `day` (yyyy-mm-dd); with no day, everything recorded counts. */
export function balanceOn(account: Account, transactions: Transaction[], transfers: Transfer[], day?: string): number {
  return roundCents(movements(account, transactions, transfers)
    .filter(m => !day || m.date <= day)
    .reduce((s, m) => s + m.amount, account.openingBalance))
}

export interface AccountBalance {
  account: Account
  balance: number
}

/** Each account's balance at the end of `day`, archived ones last. */
export function balances(accounts: Account[], transactions: Transaction[], transfers: Transfer[], day?: string): AccountBalance[] {
  return [...accounts]
    .sort((a, b) => Number(!!a.archived) - Number(!!b.archived))
    .map(account => ({ account, balance: balanceOn(account, transactions, transfers, day) }))
}

/**
 * The balance on the last day of the month, or today for the current month
 * (a later dated entry, such as a scheduled payment typed in advance, hasn't
 * happened yet).
 */
export function monthEndDay(month: Date, now: Date): string {
  const end = endOfMonth(month)
  return iso(isAfter(end, now) ? now : end)
}

/** Total balance across accounts at the end of each of the `count` months up to `month`. */
export function balanceHistory(
  accounts: Account[], transactions: Transaction[], transfers: Transfer[], month: Date, now: Date, count = 12,
) {
  const points: { label: string; value: number }[] = []
  for (let i = count - 1; i >= 0; i--) {
    const m = startOfMonth(subMonths(month, i))
    if (m > now) continue
    const day = monthEndDay(m, now)
    const total = accounts.reduce((s, a) => s + balanceOn(a, transactions, transfers, day), 0)
    points.push({ label: format(m, 'MMM yy'), value: roundCents(total) })
  }
  return points
}
