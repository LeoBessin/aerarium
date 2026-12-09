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
  /** The account the money came out of or went into; none for older entries. */
  accountId?: string
}

/** A bank account, card, cash wallet… Its balance is computed (see lib/accounts). */
export interface Account {
  id: string
  name: string
  color: string // hex
  /** The balance before the first transaction recorded in it. Can be negative. */
  openingBalance: number
  /** Hidden from pickers; its balance and history stay. */
  archived?: boolean
}

/**
 * Money moved between two of your accounts. Kept apart from transactions on
 * purpose: it's neither income nor spending, so no total, chart or budget
 * can count it by mistake. Only account balances see it.
 */
export interface Transfer {
  id: string
  date: string
  amount: number
  fromAccountId: string
  toAccountId: string
  /** Optional note. */
  label?: string
  /** Bank reference when it came from a CSV import, so it isn't imported again. */
  importRef?: string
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
  accountId?: string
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
  /** Spending cap for each calendar month, or for each period named `periodLabel`. */
  amount: number
  /** Set to make this a per-period budget: it applies to every period with this name. */
  periodLabel?: string
  /** yyyy-mm-dd. When set, overspending in the month (or period) that includes
   *  this day and in every later one is taken off the next one's budget.
   *  Unspent budget never carries forward. */
  carryFrom?: string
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
  | 'account-balances'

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
  accounts: Account[]
  transfers: Transfer[]
}

// ── Users (people who sign in; not bank accounts) ──────────────────────────

export type UserRole = 'admin' | 'member'

/** A user as the server shows it: never the password hash or TOTP secret. */
export interface PublicUser {
  id: string
  username: string
  role: UserRole
  createdAt: string
  disabled: boolean
  /** Signed in with a temporary password: it has to be changed first. */
  mustChangePassword: boolean
  totpEnabled: boolean
  recoveryCodesLeft: number
}
