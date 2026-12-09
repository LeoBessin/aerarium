/**
 * Validation schemas shared by the server (every write route, the restore)
 * and the client (checking a backup file before uploading it).
 *
 * Imported by the server at runtime, so this file must only depend on zod:
 * no '@/…' aliases, no browser APIs.
 */
import * as z from 'zod'
import type { AerariumData } from '../types/index.js'
import { roundCents } from './money.js'

// ── Building blocks ────────────────────────────────────────────────────────

const MAX_MONEY = 1_000_000_000

/** A positive amount, stored in whole cents so sums don't drift. */
export const money = z
  .number()
  .finite()
  .positive('must be above zero')
  .max(MAX_MONEY)
  .transform(roundCents)

/** A balance: like money, but zero or negative is fine. */
export const signedMoney = z
  .number()
  .finite()
  .min(-MAX_MONEY)
  .max(MAX_MONEY)
  .transform(roundCents)

/** yyyy-mm-dd, and a real calendar date. */
export const isoDate = z.iso.date()

const text = (max: number) => z.string().trim().min(1, 'is required').max(max)

/** Trimmed, non-empty, without duplicates. */
const categories = z
  .array(text(60))
  .max(20)
  .transform(list => [...new Set(list)])

const id = z.string().min(1).max(100)

/** '' from an emptied form field means "not set". */
const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v)

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'must be a #rrggbb color')

// ── Records ────────────────────────────────────────────────────────────────

export const transactionInput = z.object({
  label: text(200),
  amount: money,
  type: z.enum(['income', 'expense']),
  date: isoDate,
  categories,
  importRef: z.string().min(1).max(300).optional(),
  recurringId: z.string().min(1).max(100).optional(),
  accountId: z.preprocess(blankToUndefined, id.optional()),
})

export const accountInput = z.object({
  name: text(60),
  color: hexColor,
  openingBalance: signedMoney,
  archived: z.boolean().optional(),
})

export const transferInput = z
  .object({
    date: isoDate,
    amount: money,
    fromAccountId: id,
    toAccountId: id,
    label: z.preprocess(blankToUndefined, text(200).optional()),
    importRef: z.string().min(1).max(300).optional(),
  })
  .refine(t => t.fromAccountId !== t.toAccountId, { message: 'must be another account', path: ['toAccountId'] })

/** A new transfer, optionally replacing a transaction that was really a transfer. */
export const transferCreateInput = transferInput.safeExtend({ replaceTransactionId: id.optional() })

const periodFields = z.object({
  label: text(100),
  color: hexColor,
  startDate: isoDate,
  endDate: isoDate,
})

/** A period or rule can't end before it starts (a period's per-day figures would divide by a negative span). */
function endNotBeforeStart<T extends z.ZodType<{ startDate: string; endDate?: string | undefined }>>(schema: T) {
  return schema.refine(p => !p.endDate || p.endDate >= p.startDate, {
    message: 'must not be before the start date',
    path: ['endDate'],
  })
}

export const periodInput = endNotBeforeStart(periodFields)

export const budgetInput = z.object({
  category: text(60),
  amount: money,
  periodLabel: z.preprocess(blankToUndefined, text(60).optional()),
  carryFrom: z.preprocess(blankToUndefined, isoDate.optional()),
})

/** ISO 4217 codes this runtime knows, or null where Intl can't list them (older runtimes). */
const KNOWN_CURRENCIES: Set<string> | null = (() => {
  try {
    const list = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('currency')
    return list?.length ? new Set(list) : null
  } catch {
    return null
  }
})()

/**
 * A real currency code. A malformed one ("EURO") makes Intl.NumberFormat throw,
 * which crashed every amount on screen; a well-formed but made-up one ("XYZ")
 * formats, but isn't a currency.
 */
export const currencyCode = z
  .string()
  .regex(/^[A-Z]{3}$/, 'must be a 3-letter code')
  .refine(code => !KNOWN_CURRENCIES || KNOWN_CURRENCIES.has(code), 'is not a known currency')

export const settingsInput = z.object({ currency: currencyCode })

export const dashboardCard = z.object({
  id,
  title: z.string().trim().max(100),
  // 'spend-over-time' is the old name of daily-breakdown, still in older exports
  type: z.preprocess(
    v => (v === 'spend-over-time' ? 'daily-breakdown' : v),
    z.enum([
      'total', 'net', 'top-categories', 'daily-breakdown', 'avg-daily-per-period',
      'budget-vs-actual', 'top-category-per-period', 'category-breakdown', 'account-balances',
    ]),
  ),
  chartType: z.enum(['bar', 'line', 'pie', 'number']),
  config: z.object({
    categories: z.array(z.string()).max(50).optional(),
    periodId: id.optional(),
    dateRange: z.object({ from: isoDate, to: isoDate }).optional(),
    topN: z.number().int().min(1).max(50).optional(),
    direction: z.enum(['income', 'expense', 'both']).optional(),
    categoryMode: z.enum(['main', 'all']).optional(),
  }),
  layout: z.object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    w: z.number().int().min(1).max(12),
    h: z.number().int().min(1).max(50),
  }),
})

export const dashboardInput = z.array(dashboardCard).max(100)

/** A recurring rule as sent by the client; the server owns id and lastCreated. */
export const recurringInput = endNotBeforeStart(
  z.object({
    label: text(200),
    amount: money,
    type: z.enum(['income', 'expense']),
    categories,
    frequency: z.enum(['weekly', 'monthly', 'yearly']),
    interval: z.number().int().min(1).max(52),
    startDate: isoDate,
    // An empty end date from a cleared input means "no end"
    endDate: z.preprocess(blankToUndefined, isoDate.optional()),
    paused: z.boolean().optional(),
    accountId: z.preprocess(blankToUndefined, id.optional()),
  }),
)

export const importRuleInput = z.object({
  key: z.string().trim().min(1).max(300),
  label: text(200),
  categories,
})

export const importCommitInput = z.object({
  transactions: z.array(transactionInput.extend({ importRef: z.string().min(1).max(300) })).max(20_000),
  rules: z.array(importRuleInput).max(5_000),
})

export const bulkDeleteInput = z.object({ ids: z.array(id).min(1).max(20_000) })

export const bulkAccountInput = z.object({
  ids: z.array(id).min(1).max(20_000),
  accountId: z.preprocess(blankToUndefined, id.optional()),
})

// ── Full data file (restore) ───────────────────────────────────────────────

/** Ids must be unique within a list: updates and deletes find records by id. */
const uniqueIds = <T extends { id: string }>(list: T[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>()
  list.forEach((item, i) => {
    if (seen.has(item.id)) ctx.addIssue({ code: 'custom', message: `duplicate id "${item.id}"`, path: [i, 'id'] })
    seen.add(item.id)
  })
}

export const aerariumData = z.object({
  transactions: z.array(transactionInput.extend({ id })).superRefine(uniqueIds),
  periods: z.array(endNotBeforeStart(periodFields.extend({ id }))).superRefine(uniqueIds),
  budgets: z.array(budgetInput.extend({ id })).superRefine(uniqueIds),
  dashboard: dashboardInput.superRefine(uniqueIds),
  settings: settingsInput,
  // Older exports predate CSV import
  importRules: z.array(importRuleInput.extend({ id })).superRefine(uniqueIds).default([]),
  recurring: z
    .array(recurringInput.safeExtend({ id, lastCreated: isoDate.optional() }))
    .superRefine(uniqueIds)
    .default([]),
  // Older exports predate accounts
  accounts: z.array(accountInput.extend({ id })).superRefine(uniqueIds).default([]),
  transfers: z.array(transferInput.safeExtend({ id })).superRefine(uniqueIds).default([]),
}).superRefine((data, ctx) => {
  // Every account a record points to must exist, or its money would vanish from balances
  const known = new Set(data.accounts.map(a => a.id))
  const check = (list: { accountId?: string }[], key: 'transactions' | 'recurring') =>
    list.forEach((r, i) => {
      if (r.accountId && !known.has(r.accountId)) {
        ctx.addIssue({ code: 'custom', message: `unknown account "${r.accountId}"`, path: [key, i, 'accountId'] })
      }
    })
  check(data.transactions, 'transactions')
  check(data.recurring, 'recurring')
  data.transfers.forEach((t, i) => {
    for (const key of ['fromAccountId', 'toAccountId'] as const) {
      if (!known.has(t[key])) ctx.addIssue({ code: 'custom', message: `unknown account "${t[key]}"`, path: ['transfers', i, key] })
    }
  })
}) satisfies z.ZodType<AerariumData, unknown>

/** One readable line per problem, with where it is: "transactions[3].amount: must be above zero". */
export function describeIssues(error: z.ZodError, limit = 5): string {
  const lines = error.issues.slice(0, limit).map(issue => {
    const where = issue.path.reduce<string>(
      (s, key) => (typeof key === 'number' ? `${s}[${key}]` : s ? `${s}.${String(key)}` : String(key)),
      '',
    )
    return where ? `${where}: ${issue.message}` : issue.message
  })
  const more = error.issues.length - limit
  return lines.join('; ') + (more > 0 ? `; and ${more} more` : '')
}
