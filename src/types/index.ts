export type TransactionType = 'income' | 'expense'

export interface Transaction {
  id: string
  label: string
  amount: number
  type: TransactionType
  /** The first one is the main category: category charts count the transaction
   *  there once. The others are extra tags (see mainCategory in lib/metrics). */
  categories: string[]
  date: string // ISO 8601
  /** Bank reference of an imported transaction, used to skip it on re-import. */
  importRef?: string
  /** The recurring rule that created this transaction, if any. */
  recurringId?: string
}

export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly'

/**
 * A transaction that repeats. The server creates each occurrence as a normal
 * transaction once its date has come (see server/src/recurring.ts); after
 * that it's yours to edit or delete like any other.
 */
export interface RecurringRule {
  id: string
  label: string
  amount: number
  type: TransactionType
  categories: string[]
  frequency: RecurringFrequency
  /** Every `interval` weeks/months/years (1 = every one). */
  interval: number
  /** First occurrence, yyyy-mm-dd. Later ones are counted from it. */
  startDate: string
  /** No occurrence after this date, if set. */
  endDate?: string
  paused?: boolean
  /** Date of the last occurrence created: later ones only are created, so
   *  deleting a created transaction doesn't bring it back. */
  lastCreated?: string
}

/** Learned mapping from a bank statement label to how the user files it. */
export interface ImportRule {
  id: string
  /** Normalized bank label (see bankKey() in lib/bankImport). */
  key: string
  label: string
  categories: string[]
}

export interface Period {
  id: string
  label: string
  color: string // hex
  startDate: string
  endDate: string
}

export interface Budget {
  id: string
  category: string
  amount: number // monthly cap
}

export type CardType =
  | 'total'
  | 'net'
  | 'top-categories'
  | 'daily-breakdown'
  | 'avg-daily-per-period'
  | 'budget-vs-actual'
  | 'top-category-per-period'
  | 'category-breakdown'

export type ChartType = 'bar' | 'line' | 'pie' | 'number'

export interface CardConfig {
  categories?: string[]
  periodId?: string
  dateRange?: { from: string; to: string }
  topN?: number
  direction?: 'income' | 'expense' | 'both'
  /** Category cards: count each transaction once in its main category (default),
   *  or fully in every category it has (tags overlap, totals exceed spending). */
  categoryMode?: 'main' | 'all'
}

export interface DashboardCard {
  id: string
  title: string
  type: CardType
  chartType: ChartType
  config: CardConfig
  layout: { x: number; y: number; w: number; h: number }
}

export interface Settings {
  currency: string
}

export interface AerariumData {
  transactions: Transaction[]
  periods: Period[]
  budgets: Budget[]
  dashboard: DashboardCard[]
  settings: Settings
  importRules: ImportRule[]
  recurring: RecurringRule[]
}
