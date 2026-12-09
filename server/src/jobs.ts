import fs from 'fs'
import path from 'path'
import type { AuthContext } from './auth.js'
import { isUserId, userDir } from './paths.js'
import { catchUpRecurring } from './recurring.js'
import { createStore } from './store.js'

/**
 * Create every user's recurring transactions that are due, so they appear
 * even for someone who hasn't opened the app (loading transactions does the
 * same for the user who does). Each user's file is read and written on its
 * own; a damaged one is logged and skipped. Returns how many were created.
 */
export function catchUpAllUsers(ctx: AuthContext, today?: string): number {
  let total = 0
  for (const user of ctx.registry.list()) {
    if (user.disabled) continue
    try {
      const store = createStore(userDir(ctx.dataDir, user.id))
      const data = store.read()
      const created = catchUpRecurring(data, today)
      if (created.length) {
        store.write(data)
        total += created.length
        console.log(`Recurring: created ${created.length} transaction(s) for ${user.username}`)
      }
    } catch (e) {
      console.error(`Recurring: skipped ${user.username}: ${(e as Error).message}`)
    }
  }
  return total
}

/** User folders with no user (a delete stopped half way): logged, never deleted automatically. */
export function findOrphanUserDirs(ctx: AuthContext): string[] {
  const root = path.join(ctx.dataDir, 'users')
  if (!fs.existsSync(root)) return []
  const known = new Set(ctx.registry.list().map(u => u.id))
  return fs.readdirSync(root).filter(name => isUserId(name) && !known.has(name)).map(name => path.join(root, name))
}

/** Hourly: drop expired sessions and stale sign-in counters, and create due recurring transactions. */
export function startJobs(ctx: AuthContext): NodeJS.Timeout {
  const run = () => {
    ctx.sessions.sweep()
    ctx.ipLimiter.sweep()
    ctx.userLimiter.sweep()
    catchUpAllUsers(ctx)
  }
  run()
  const timer = setInterval(run, 60 * 60_000)
  timer.unref() // never keeps the process alive on its own
  return timer
}
