import { useState, useEffect, useMemo, useRef } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { AppLayout } from '@/components/layout/AppLayout'
import DashboardPage from '@/pages/DashboardPage'
import TransactionsPage from '@/pages/TransactionsPage'
import CalendarPage from '@/pages/CalendarPage'
import RecurringPage from '@/pages/RecurringPage'
import SettingsPage from '@/pages/SettingsPage'
import PeriodReportPage from '@/pages/PeriodReportPage'
import AccountsPage from '@/pages/AccountsPage'
import ImportPage from '@/pages/ImportPage'
import { SignInScreen } from '@/components/auth/SignInScreen'
import { Toaster } from '@/components/ui/toaster'
import { api, LOCKED_EVENT, type SignInStage } from '@/lib/api'
import { flushPendingDeletes } from '@/lib/toast'
import { CurrentUserContext, type CurrentUser } from '@/hooks/useCurrentUser'
import type { PublicUser } from '@/types'

type AuthState =
  | { status: 'checking' }
  | { status: 'signed-out'; resume?: { stage: SignInStage; user: PublicUser }; notice?: string }
  | { status: 'in'; user: PublicUser }

export default function App() {
  const [auth, setAuth] = useState<AuthState>({ status: 'checking' })
  /** Whose data the app has shown in this page load, to never show it to someone else. */
  const shownUserId = useRef<string | null>(null)

  useEffect(() => {
    // /auth/me doesn't read the data file, so a damaged one (503 on data
    // routes) still lets the app open and Settings → Backups restore it
    api.auth.me()
      .then(({ stage, user }) => setAuth(
        stage === 'full' && !user.mustChangePassword ? { status: 'in', user } : { status: 'signed-out', resume: { stage, user } },
      ))
      .catch(() => setAuth({ status: 'signed-out' }))
  }, [])

  useEffect(() => {
    // Any request rejected for its session (expired, signed out elsewhere,
    // password changed) shows the sign-in screen, rather than leaving pages
    // showing empty lists
    const lock = () => setAuth({ status: 'signed-out', notice: 'Your session has ended. Sign in again to continue.' })
    window.addEventListener(LOCKED_EVENT, lock)
    return () => window.removeEventListener(LOCKED_EVENT, lock)
  }, [])

  useEffect(() => {
    if (auth.status === 'in') shownUserId.current = auth.user.id
  }, [auth])

  useEffect(() => {
    // Back to this tab: pick up changes made elsewhere (username, recovery
    // codes used, role). A lost session shows up as LOCKED_EVENT.
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      api.auth.me()
        .then(({ stage, user }) => setAuth(prev =>
          prev.status === 'in' && stage === 'full' && user.id === prev.user.id && !user.mustChangePassword ? { status: 'in', user } : prev))
        .catch(() => {})
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  function signedIn(user: PublicUser) {
    // Someone else signed in where another user's data was open: start from a
    // clean page, so nothing of theirs is still held in memory
    if (shownUserId.current && shownUserId.current !== user.id) {
      window.location.reload()
      return
    }
    setAuth({ status: 'in', user })
  }

  const current = useMemo<CurrentUser | null>(() => auth.status !== 'in' ? null : {
    user: auth.user,
    setUser: user => setAuth({ status: 'in', user }),
    async signOut() {
      // Deletes still in their Undo window go out now, with this session
      await flushPendingDeletes().catch(() => {})
      await api.auth.logout().catch(() => {})
      // A fresh page: nothing of this user's stays in memory for the next one
      window.location.replace('/')
    },
  }, [auth])

  return (
    <>
      {auth.status === 'signed-out' && <SignInScreen resume={auth.resume} notice={auth.notice} onSignedIn={signedIn} />}
      {/* checking: brief blank while probing */}
      {current && (
        <CurrentUserContext.Provider value={current}>
          <BrowserRouter>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/transactions" element={<TransactionsPage />} />
                <Route path="/transactions/import" element={<ImportPage />} />
                <Route path="/calendar" element={<CalendarPage />} />
                <Route path="/periods/:id" element={<PeriodReportPage />} />
                <Route path="/recurring" element={<RecurringPage />} />
                <Route path="/accounts" element={<AccountsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </CurrentUserContext.Provider>
      )}
      <Toaster />
    </>
  )
}
