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
  PublicUser,
  UserRole,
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

/**
 * A 401: not signed in, or a sign-in step refused (wrong password or code).
 * `restart`: the half-done sign-in has ended; start again from the password.
 */
export class AuthError extends Error {
  constructor(message: string, readonly restart = false) {
    super(message)
  }
}

/** Fired when the server rejects the session (expired, signed out elsewhere,
 *  password changed…). App listens for it and shows the sign-in screen. */
export const LOCKED_EVENT = 'aerarium:locked'

/** How far a browser is through signing in: password done, code next ('totp'),
 *  or authenticator to set up first ('totp-setup'); 'full' is signed in. */
export type SignInStage = 'full' | 'totp' | 'totp-setup'

/** A new TOTP secret, to scan (uri, as a QR code) or type in (secret). */
export interface TotpSetup {
  secret: string
  uri: string
}

async function send(path: string, options?: RequestInit): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...options,
  })
  if (res.status === 401) {
    let body: { error?: string; restart?: boolean } = {}
    try { body = await res.json() } catch { /* not JSON */ }
    // Sign-in steps answer 401 to a wrong password or code: not a lost session
    if (!path.startsWith('/auth/')) window.dispatchEvent(new Event(LOCKED_EVENT))
    throw new AuthError(body.error ?? 'Unauthorized', body.restart ?? false)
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
    /** Step 1. Opens a short pre-auth session for the code (or the authenticator setup). */
    login: (username: string, password: string) =>
      req<{ stage: SignInStage }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
    /** Step 2: a code from the authenticator, or a recovery code. */
    totp: (code: string) =>
      req<{ user: PublicUser; usedRecoveryCode?: boolean }>('/auth/totp', { method: 'POST', body: JSON.stringify({ code }) }),
    /** First sign-in without an authenticator: a secret to scan… */
    totpSetup: () => req<TotpSetup>('/auth/totp/setup', { method: 'POST' }),
    /** …then a code from it. The recovery codes are shown once, here. */
    totpSetupConfirm: (code: string) =>
      req<{ user: PublicUser; recoveryCodes: string[] }>('/auth/totp/setup/confirm', { method: 'POST', body: JSON.stringify({ code }) }),
    me: () => req<{ stage: SignInStage; user: PublicUser }>('/auth/me'),
    logout: () =>
      req<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  },
  /** The signed-in user's own account (not bank accounts). */
  profile: {
    changePassword: (currentPassword: string, newPassword: string) =>
      req<{ user: PublicUser }>('/users/me/password', { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }) }),
    changeUsername: (username: string) =>
      req<{ user: PublicUser }>('/users/me/username', { method: 'PUT', body: JSON.stringify({ username }) }),
    signOutOthers: () => req<{ ok: boolean }>('/users/me/sign-out-others', { method: 'POST' }),
    /** Move to a new authenticator: password first, then a code from the new one. */
    totpSetup: (password: string) =>
      req<TotpSetup>('/users/me/totp/setup', { method: 'POST', body: JSON.stringify({ password }) }),
    totpConfirm: (code: string) =>
      req<{ user: PublicUser; recoveryCodes: string[] }>('/users/me/totp/confirm', { method: 'POST', body: JSON.stringify({ code }) }),
    newRecoveryCodes: (code: string) =>
      req<{ user: PublicUser; recoveryCodes: string[] }>('/users/me/totp/recovery-codes', { method: 'POST', body: JSON.stringify({ code }) }),
  },
  /** Admins only. */
  users: {
    list: () => req<PublicUser[]>('/users'),
    create: (username: string, password: string, role: UserRole) =>
      req<PublicUser>('/users', { method: 'POST', body: JSON.stringify({ username, password, role }) }),
    update: (id: string, change: { role?: UserRole; disabled?: boolean }) =>
      req<PublicUser>(`/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(change) }),
    /** A temporary password: they choose a new one at their next sign-in. */
    setPassword: (id: string, password: string) =>
      req<PublicUser>(`/users/${encodeURIComponent(id)}/password`, { method: 'PUT', body: JSON.stringify({ password }) }),
    resetTotp: (id: string) =>
      req<PublicUser>(`/users/${encodeURIComponent(id)}/totp/reset`, { method: 'POST' }),
    delete: (id: string, confirmUsername: string) =>
      req<{ deleted: number }>(`/users/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ confirmUsername }) }),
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
