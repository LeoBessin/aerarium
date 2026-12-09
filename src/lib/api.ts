import type {
  Transaction,
  Period,
  Budget,
  DashboardCard,
  Settings,
  AerariumData,
  ImportRule,
  RecurringRule,
  Account,
  Transfer,
} from '@/types'

/** A recurring rule as the client edits it: the server sets id and lastCreated. */
export type RecurringInput = Omit<RecurringRule, 'id' | 'lastCreated'>

const BASE = '/api'

/** An automatic copy of the data file (see server/src/store.ts). */
export interface BackupInfo {
  name: string
  /** daily: before the first change of a day. pre-restore: before a restore replaced everything. */
  kind: 'daily' | 'pre-restore'
  size: number
  modifiedAt: string
}

export class AuthError extends Error {}

/** Fired when the server rejects the session (expired, or the server restarted
 *  and lost its in-memory sessions). App listens for it and shows the lock screen. */
export const LOCKED_EVENT = 'aerarium:locked'

async function send(path: string, options?: RequestInit): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...options,
  })
  if (res.status === 401) {
    // A wrong password on the lock screen is a 401 too, but not a lost session
    if (path !== '/auth/login') window.dispatchEvent(new Event(LOCKED_EVENT))
    throw new AuthError('Unauthorized')
  }
  if (!res.ok) {
    const body = await res.text()
    let message = body
    try { message = (JSON.parse(body) as { error?: string }).error ?? body } catch { /* plain text */ }
    throw new Error(message ? `${message} (${res.status})` : `Server error ${res.status}`)
  }
  return res
}

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  return (await send(path, options)).json() as Promise<T>
}

// Transactions
export const api = {
  auth: {
    login: (password: string) =>
      req<{ ok: boolean }>('/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
    logout: () =>
      req<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  },
  transactions: {
    list: () => req<Transaction[]>('/transactions'),
    create: (tx: Omit<Transaction, 'id'>) =>
      req<Transaction>('/transactions', { method: 'POST', body: JSON.stringify(tx) }),
    update: (id: string, tx: Partial<Transaction>) =>
      req<Transaction>(`/transactions/${id}`, { method: 'PUT', body: JSON.stringify(tx) }),
    delete: (id: string) =>
      req<{ deleted: number }>(`/transactions/${id}`, { method: 'DELETE' }),
    bulkDelete: (ids: string[]) =>
      req<{ deleted: number }>('/transactions', { method: 'DELETE', body: JSON.stringify({ ids }) }),
    /** accountId '' takes them out of any account. */
    setAccount: (ids: string[], accountId: string) =>
      req<{ updated: number }>('/transactions/account', { method: 'PATCH', body: JSON.stringify({ ids, accountId }) }),
  },
  accounts: {
    list: () => req<Account[]>('/accounts'),
    create: (a: Omit<Account, 'id'>) =>
      req<Account>('/accounts', { method: 'POST', body: JSON.stringify(a) }),
    update: (id: string, a: Partial<Account>) =>
      req<Account>(`/accounts/${id}`, { method: 'PUT', body: JSON.stringify(a) }),
    delete: (id: string) =>
      req<{ deleted: number }>(`/accounts/${id}`, { method: 'DELETE' }),
  },
  transfers: {
    list: () => req<Transfer[]>('/transfers'),
    /** With replaceTransactionId, that transaction is deleted in the same save. */
    create: (t: Omit<Transfer, 'id'> & { replaceTransactionId?: string }) =>
      req<Transfer>('/transfers', { method: 'POST', body: JSON.stringify(t) }),
    update: (id: string, t: Partial<Transfer>) =>
      req<Transfer>(`/transfers/${id}`, { method: 'PUT', body: JSON.stringify(t) }),
    delete: (id: string) =>
      req<{ deleted: number }>(`/transfers/${id}`, { method: 'DELETE' }),
  },
  periods: {
    list: () => req<Period[]>('/periods'),
    create: (p: Omit<Period, 'id'>) =>
      req<Period>('/periods', { method: 'POST', body: JSON.stringify(p) }),
    update: (id: string, p: Partial<Period>) =>
      req<Period>(`/periods/${id}`, { method: 'PUT', body: JSON.stringify(p) }),
    delete: (id: string) =>
      req<{ deleted: number }>(`/periods/${id}`, { method: 'DELETE' }),
  },
  budgets: {
    list: () => req<Budget[]>('/budgets'),
    create: (b: Omit<Budget, 'id'>) =>
      req<Budget>('/budgets', { method: 'POST', body: JSON.stringify(b) }),
    update: (id: string, b: Partial<Budget>) =>
      req<Budget>(`/budgets/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
    delete: (id: string) =>
      req<{ deleted: number }>(`/budgets/${id}`, { method: 'DELETE' }),
  },
  dashboard: {
    get: () => req<DashboardCard[]>('/dashboard'),
    save: (cards: DashboardCard[]) =>
      req<DashboardCard[]>('/dashboard', { method: 'PUT', body: JSON.stringify(cards) }),
  },
  imports: {
    rules: () => req<ImportRule[]>('/imports/rules'),
    deleteRule: (id: string) =>
      req<{ deleted: number }>(`/imports/rules/${id}`, { method: 'DELETE' }),
    commit: (transactions: Omit<Transaction, 'id'>[], rules: Omit<ImportRule, 'id'>[]) =>
      req<{ created: number; skipped: number }>('/imports/commit', {
        method: 'POST',
        body: JSON.stringify({ transactions, rules }),
      }),
  },
  settings: {
    get: () => req<Settings>('/settings'),
    update: (s: Partial<Settings>) =>
      req<Settings>('/settings', { method: 'PUT', body: JSON.stringify(s) }),
    // Through send(), so an expired session locks the app instead of downloading
    // the 401 error body as aerarium.json
    export: async () => (await send('/settings/export')).blob(),
    /** Replaces everything; the server keeps a copy of the current data first. */
    import: (data: AerariumData) =>
      req<{ ok: boolean; backup: string | null }>('/settings/import', { method: 'POST', body: JSON.stringify(data) }),
  },
  recurring: {
    list: () => req<RecurringRule[]>('/recurring'),
    /** `created`: occurrences already due, created at once. */
    create: (rule: RecurringInput) =>
      req<{ rule: RecurringRule; created: number }>('/recurring', { method: 'POST', body: JSON.stringify(rule) }),
    update: (id: string, rule: Partial<RecurringInput>) =>
      req<{ rule: RecurringRule; created: number }>(`/recurring/${id}`, { method: 'PUT', body: JSON.stringify(rule) }),
    delete: (id: string) =>
      req<{ deleted: number }>(`/recurring/${id}`, { method: 'DELETE' }),
  },
  backups: {
    list: () => req<BackupInfo[]>('/backups'),
    download: async (name: string) => (await send(`/backups/${encodeURIComponent(name)}`)).blob(),
    restore: (name: string) =>
      req<{ ok: boolean; backup: string | null }>(`/backups/${encodeURIComponent(name)}/restore`, { method: 'POST' }),
  },
}
