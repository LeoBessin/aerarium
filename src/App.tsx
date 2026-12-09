import { useState, useEffect } from 'react'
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
import { LockScreen } from '@/components/auth/LockScreen'
import { Toaster } from '@/components/ui/toaster'
import { api, AuthError, LOCKED_EVENT } from '@/lib/api'

export default function App() {
  // null = unknown (checking), false = locked, true = authenticated
  const [authed, setAuthed] = useState<boolean | null>(null)

  useEffect(() => {
    // Probe any protected endpoint to see if we have a valid session. Only a
    // 401 means locked: if the data file is damaged (503) the app must still
    // open, so Settings → Backups can restore it.
    api.settings.get()
      .then(() => setAuthed(true))
      .catch(err => setAuthed(!(err instanceof AuthError) && !(err instanceof TypeError)))
  }, [])

  useEffect(() => {
    // Any request rejected for its session locks the app, rather than leaving
    // pages showing empty lists
    const lock = () => setAuthed(false)
    window.addEventListener(LOCKED_EVENT, lock)
    return () => window.removeEventListener(LOCKED_EVENT, lock)
  }, [])

  return (
    <>
      {authed === false && <LockScreen onAuthenticated={() => setAuthed(true)} />}
      {/* authed === null: brief blank while probing */}
      {authed === true && (
        <BrowserRouter>
          <Routes>
            <Route element={<AppLayout onLogout={() => setAuthed(false)} />}>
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
      )}
      <Toaster />
    </>
  )
}
