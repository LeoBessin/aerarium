import { useState } from 'react'
import { Coins } from 'lucide-react'
import { api, AuthError, type SignInStage } from '@/lib/api'
import { notify } from '@/lib/toast'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { TotpSetupPanel } from './TotpSetupPanel'
import { RecoveryCodes } from './RecoveryCodes'
import { ChangePasswordForm } from './ChangePasswordForm'
import type { PublicUser } from '@/types'

type Step =
  | { kind: 'credentials' }
  | { kind: 'totp' }
  | { kind: 'totp-setup' }
  | { kind: 'recovery-codes'; user: PublicUser; codes: string[] }
  | { kind: 'change-password'; user: PublicUser }

interface Props {
  /** Where to pick up: a sign-in half done before a reload, or a temporary password to change. */
  resume?: { stage: SignInStage; user: PublicUser }
  /** Shown above the form, e.g. why the session ended. */
  notice?: string
  onSignedIn: (user: PublicUser) => void
}

/** Turn an API error into a sentence for the form. */
function describe(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return 'Could not reach the server.'
  return err instanceof Error ? err.message.replace(/ \(\d{3}\)$/, '') : fallback
}

const TITLES: Record<Step['kind'], string> = {
  'credentials': 'Sign in',
  'totp': 'Two-factor authentication',
  'totp-setup': 'Set up two-factor authentication',
  'recovery-codes': 'Save your recovery codes',
  'change-password': 'Choose a new password',
}

/**
 * Signing in: username and password, then a code from the authenticator app.
 * Someone without one yet (first sign-in) sets it up here: it's required for
 * everyone. A temporary password from an admin is changed last.
 */
export function SignInScreen({ resume, notice, onSignedIn }: Props) {
  const initial = (): Step => {
    if (!resume) return { kind: 'credentials' }
    if (resume.stage === 'totp') return { kind: 'totp' }
    if (resume.stage === 'totp-setup') return { kind: 'totp-setup' }
    return resume.user.mustChangePassword ? { kind: 'change-password', user: resume.user } : { kind: 'credentials' }
  }
  const [step, setStep] = useState<Step>(initial)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(notice ?? null)
  const [busy, setBusy] = useState(false)

  /** After the second factor: a temporary password still has to be changed. */
  function finish(user: PublicUser) {
    if (user.mustChangePassword) setStep({ kind: 'change-password', user })
    else onSignedIn(user)
  }

  function restart(message: string) {
    setStep({ kind: 'credentials' })
    setPassword('')
    setCode('')
    setUseRecovery(false)
    setError(message)
  }

  async function submitCredentials(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setInfo(null)
    setBusy(true)
    try {
      const { stage } = await api.auth.login(username, password)
      setPassword('')
      setStep(stage === 'totp-setup' ? { kind: 'totp-setup' } : { kind: 'totp' })
    } catch (err) {
      setError(describe(err, 'Sign-in failed'))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const { user, usedRecoveryCode } = await api.auth.totp(code.trim())
      if (usedRecoveryCode) {
        notify({ title: `You used a recovery code; ${user.recoveryCodesLeft} left. You can make new ones in Settings → Profile.`, duration: 10_000 })
      }
      finish(user)
    } catch (err) {
      if (err instanceof AuthError && err.restart) return restart(err.message)
      setError(describe(err, 'That code didn’t work'))
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  async function confirmSetup(setupCode: string) {
    try {
      const { user, recoveryCodes } = await api.auth.totpSetupConfirm(setupCode)
      setStep({ kind: 'recovery-codes', user, codes: recoveryCodes })
    } catch (err) {
      if (err instanceof AuthError && err.restart) restart(err.message)
      throw err
    }
  }

  async function cancel() {
    await api.auth.logout().catch(() => {})
    restart('')
    setError(null)
  }

  return (
    <div className="fixed inset-0 overflow-y-auto bg-background">
      <div className="min-h-full flex items-center justify-center px-4 py-10">
        <div className={step.kind === 'totp-setup' || step.kind === 'recovery-codes' ? 'w-full max-w-md' : 'w-full max-w-xs'}>
          <div className="flex items-center gap-2.5 mb-6">
            <span className="h-7 w-7 rounded-md bg-accent flex items-center justify-center" aria-hidden>
              <Coins className="h-4 w-4 text-white" />
            </span>
            <h1 className="text-sm font-semibold text-text-primary tracking-tight">{TITLES[step.kind]}</h1>
          </div>

          {info && <p role="status" className="mb-4 text-xs text-text-secondary rounded-md border border-border bg-surface px-3 py-2">{info}</p>}

          {step.kind === 'credentials' && (
            <form onSubmit={submitCredentials} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="signin-username">Username</Label>
                <Input
                  id="signin-username"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  autoFocus
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="signin-password">Password</Label>
                <Input
                  id="signin-password"
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
              {error && <p role="alert" className="text-xs text-danger">{error}</p>}
              <Button type="submit" className="w-full" disabled={busy || !username.trim() || !password}>
                {busy ? 'Checking…' : 'Continue'}
              </Button>
            </form>
          )}

          {step.kind === 'totp' && (
            <form onSubmit={submitCode} className="space-y-3">
              <p className="text-xs text-text-muted">
                {useRecovery
                  ? 'Enter one of the recovery codes you saved when you set up two-factor authentication. Each works once.'
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="signin-code">{useRecovery ? 'Recovery code' : 'Code'}</Label>
                <Input
                  id="signin-code"
                  key={useRecovery ? 'recovery' : 'totp'}
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  autoFocus
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  spellCheck={false}
                  inputMode={useRecovery ? 'text' : 'numeric'}
                  placeholder={useRecovery ? 'xxxxx-xxxxx' : '123456'}
                  maxLength={useRecovery ? 11 : 7}
                  className="font-mono tracking-widest"
                />
              </div>
              {error && <p role="alert" className="text-xs text-danger">{error}</p>}
              <Button type="submit" className="w-full" disabled={busy || !code.trim()}>
                {busy ? 'Checking…' : 'Sign in'}
              </Button>
              <div className="flex justify-between text-xs">
                <button type="button" className="text-text-muted hover:text-text-secondary" onClick={() => { setUseRecovery(!useRecovery); setCode(''); setError(null) }}>
                  {useRecovery ? 'Use the authenticator app' : 'Use a recovery code'}
                </button>
                <button type="button" className="text-text-muted hover:text-text-secondary" onClick={cancel}>Back</button>
              </div>
            </form>
          )}

          {step.kind === 'totp-setup' && (
            <div className="space-y-3">
              <p className="text-xs text-text-secondary">
                Aerarium asks for a code from an authenticator app at every sign-in, on top of your password.
                Set it up once now.
              </p>
              <TotpSetupPanel load={api.auth.totpSetup} confirm={confirmSetup} submitLabel="Turn on and continue" />
              <button type="button" className="text-xs text-text-muted hover:text-text-secondary" onClick={cancel}>Cancel</button>
            </div>
          )}

          {step.kind === 'recovery-codes' && (
            <RecoveryCodes codes={step.codes} username={step.user.username} onDone={() => finish(step.user)} />
          )}

          {step.kind === 'change-password' && (
            <div className="space-y-3">
              <p className="text-xs text-text-secondary">
                An admin gave you a temporary password. Choose your own to continue.
              </p>
              <ChangePasswordForm currentLabel="Temporary password" submitLabel="Save and continue" onDone={onSignedIn} />
              <button type="button" className="text-xs text-text-muted hover:text-text-secondary" onClick={cancel}>Sign out</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
