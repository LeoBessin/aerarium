import { useState } from 'react'
import { format } from 'date-fns'
import { KeyRound, LogOut, ShieldCheck, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm'
import { TotpSetupPanel } from '@/components/auth/TotpSetupPanel'
import { RecoveryCodes } from '@/components/auth/RecoveryCodes'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { api, type TotpSetup } from '@/lib/api'
import { errorMessage, notify } from '@/lib/toast'

const clean = (e: unknown, fallback: string) => errorMessage(e, fallback).replace(/ \(\d{3}\)$/, '')

type TotpDialog =
  | { kind: 'password' }
  | { kind: 'setup'; setup: TotpSetup }
  | { kind: 'code' }
  | { kind: 'codes'; codes: string[] }

/**
 * The signed-in user's own account: username, password, authenticator and
 * sessions. (Bank accounts are on the Accounts page.)
 */
export function ProfileSection() {
  const { user, setUser } = useCurrentUser()
  const [username, setUsername] = useState(user.username)
  const [savingName, setSavingName] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [dialog, setDialog] = useState<TotpDialog | null>(null)
  const [dialogInput, setDialogInput] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function saveUsername(e: React.FormEvent) {
    e.preventDefault()
    setSavingName(true)
    try {
      const { user: updated } = await api.profile.changeUsername(username)
      setUser(updated)
      setUsername(updated.username)
      notify({ title: `Your username is now “${updated.username}”` })
    } catch (err) {
      notify({ title: clean(err, "Couldn't change the username"), variant: 'error' })
    } finally {
      setSavingName(false)
    }
  }

  async function signOutOthers() {
    try {
      await api.profile.signOutOthers()
      notify({ title: 'Signed out of every other browser and device' })
    } catch (err) {
      notify({ title: clean(err, "Couldn't sign out the other sessions"), variant: 'error' })
    }
  }

  function openDialog(d: TotpDialog) {
    setDialog(d)
    setDialogInput('')
    setDialogError(null)
  }

  /** "New authenticator", step 1: the password, checked by the server as it makes the new secret. */
  async function startNewAuthenticator(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setDialogError(null)
    try {
      // A wrong password shows on this step; the panel then shows this setup
      setDialog({ kind: 'setup', setup: await api.profile.totpSetup(dialogInput) })
    } catch (err) {
      setDialogError(clean(err, 'That password is wrong'))
    } finally {
      setBusy(false)
    }
  }

  async function newRecoveryCodes(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setDialogError(null)
    try {
      const { user: updated, recoveryCodes } = await api.profile.newRecoveryCodes(dialogInput.trim())
      setUser(updated)
      setDialog({ kind: 'codes', codes: recoveryCodes })
    } catch (err) {
      setDialogError(clean(err, 'That code didn’t work'))
      setDialogInput('')
    } finally {
      setBusy(false)
    }
  }

  const titles: Record<TotpDialog['kind'], string> = {
    password: 'Move to a new authenticator',
    setup: 'Move to a new authenticator',
    code: 'New recovery codes',
    codes: 'Save your recovery codes',
  }

  return (
    <section id="profile" className="space-y-4 scroll-mt-4">
      <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Profile</h2>

      <form className="space-y-1.5" onSubmit={saveUsername}>
        <Label htmlFor="profile-username">Username</Label>
        <div className="flex gap-2">
          <Input
            id="profile-username"
            className="flex-1"
            value={username}
            onChange={e => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Button type="submit" variant="outline" disabled={savingName || !username.trim() || username.trim().toLowerCase() === user.username}>
            Save
          </Button>
        </div>
        <p className="text-2xs text-text-muted">You sign in with it. 3 to 32 letters, digits, dots, dashes or underscores.</p>
      </form>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm text-text-primary"><KeyRound className="h-4 w-4 text-text-muted" /> Password</span>
          {!showPassword && <Button variant="outline" size="sm" onClick={() => setShowPassword(true)}>Change</Button>}
        </div>
        {showPassword && (
          <div className="rounded-md border border-border p-3">
            <ChangePasswordForm onDone={u => { setUser(u); setShowPassword(false); notify({ title: 'Password changed. Your other sessions were signed out.' }) }} />
          </div>
        )}
      </div>

      <div className="space-y-2">
        <span className="flex items-center gap-2 text-sm text-text-primary"><ShieldCheck className="h-4 w-4 text-success" /> Two-factor authentication: on</span>
        <p className="text-xs text-text-muted">
          A code from your authenticator app is asked at every sign-in.
          {' '}{user.recoveryCodesLeft} recovery code{user.recoveryCodesLeft === 1 ? '' : 's'} left
          {user.recoveryCodesLeft <= 3 && <span className="text-warning"> — make new ones soon</span>}.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => openDialog({ kind: 'password' })}>
            <Smartphone className="h-3.5 w-3.5" />
            New authenticator
          </Button>
          <Button variant="outline" size="sm" onClick={() => openDialog({ kind: 'code' })}>New recovery codes</Button>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-text-muted">
          Signed in on a shared or lost device? End every session except this one.
          Member since {format(new Date(user.createdAt), 'd MMM yyyy')}.
        </p>
        <Button variant="outline" size="sm" onClick={signOutOthers}>
          <LogOut className="h-3.5 w-3.5" />
          Sign out other sessions
        </Button>
      </div>

      <Dialog open={!!dialog} onOpenChange={open => { if (!open && !busy) setDialog(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{dialog ? titles[dialog.kind] : ''}</DialogTitle>
          </DialogHeader>
          {dialog?.kind === 'password' && (
            <form className="space-y-3" onSubmit={startNewAuthenticator}>
              <p className="text-xs text-text-muted">
                For a new phone or app. The current one stops working once the new one is confirmed,
                your recovery codes are replaced, and your other sessions are signed out.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="totp-password">Your password</Label>
                <Input id="totp-password" type="password" autoComplete="current-password" autoFocus value={dialogInput} onChange={e => setDialogInput(e.target.value)} />
              </div>
              {dialogError && <p role="alert" className="text-xs text-danger">{dialogError}</p>}
              <Button type="submit" disabled={busy || !dialogInput}>{busy ? 'Checking…' : 'Continue'}</Button>
            </form>
          )}
          {dialog?.kind === 'setup' && (
            <TotpSetupPanel
              load={async () => dialog.setup}
              confirm={async code => {
                const { user: updated, recoveryCodes } = await api.profile.totpConfirm(code)
                setUser(updated)
                setDialog({ kind: 'codes', codes: recoveryCodes })
              }}
              submitLabel="Switch to this authenticator"
            />
          )}
          {dialog?.kind === 'code' && (
            <form className="space-y-3" onSubmit={newRecoveryCodes}>
              <p className="text-xs text-text-muted">Your current recovery codes stop working. Enter a code from your authenticator app to continue.</p>
              <div className="space-y-1.5">
                <Label htmlFor="recovery-code">Code from the app</Label>
                <Input
                  id="recovery-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={7}
                  className="font-mono tracking-widest"
                  value={dialogInput}
                  onChange={e => setDialogInput(e.target.value)}
                />
              </div>
              {dialogError && <p role="alert" className="text-xs text-danger">{dialogError}</p>}
              <Button type="submit" disabled={busy || dialogInput.replace(/\s/g, '').length !== 6}>{busy ? 'Checking…' : 'Make new codes'}</Button>
            </form>
          )}
          {dialog?.kind === 'codes' && (
            <RecoveryCodes codes={dialog.codes} username={user.username} doneLabel="Done" onDone={() => setDialog(null)} />
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
