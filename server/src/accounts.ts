import type { Response } from 'express'
import type { AerariumData } from '../../src/types/index.js'

/**
 * Answer 400 and return false when a record points to an account that doesn't
 * exist: its money would silently drop out of every balance.
 */
export function accountsExist(data: AerariumData, ids: (string | undefined)[], res: Response): boolean {
  const known = new Set(data.accounts.map(a => a.id))
  const missing = ids.find(id => id !== undefined && !known.has(id))
  if (missing === undefined) return true
  res.status(400).json({ error: `Unknown account "${missing}"` })
  return false
}
