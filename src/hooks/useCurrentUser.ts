import { createContext, useContext } from 'react'
import type { PublicUser } from '@/types'

/** The signed-in user (a person, not a bank account), for the sidebar and Settings. */
export interface CurrentUser {
  user: PublicUser
  /** After a change to the profile (username, recovery codes left…). */
  setUser: (user: PublicUser) => void
  signOut: () => Promise<void>
}

export const CurrentUserContext = createContext<CurrentUser | null>(null)

export function useCurrentUser(): CurrentUser {
  const value = useContext(CurrentUserContext)
  if (!value) throw new Error('useCurrentUser outside the signed-in app')
  return value
}
