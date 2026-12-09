import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/toast'
import type { PublicUser } from '@/types'

const MIN_LENGTH = 8

interface Props {
  onDone: (user: PublicUser) => void
  currentLabel?: string
  submitLabel?: string
}

/** Current password, then the new one twice. Used for temporary passwords and in Profile. */
export function ChangePasswordForm({ onDone, currentLabel = 'Current password', submitLabel = 'Change password' }: Props) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const problem =
    next && next.length < MIN_LENGTH ? `At least ${MIN_LENGTH} characters.`
    : repeat && next !== repeat ? "The two new passwords don't match."
    : null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (problem) return
    setError(null)
    setBusy(true)
    try {
      const { user } = await api.profile.changePassword(current, next)
      setCurrent(''); setNext(''); setRepeat('')
      onDone(user)
    } catch (err) {
      setError(errorMessage(err, "Couldn't change the password").replace(/ \(\d{3}\)$/, ''))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {/* Lets password managers file the new password under the right account */}
      <div className="space-y-1.5">
        <Label htmlFor="pw-current">{currentLabel}</Label>
        <Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pw-new">New password</Label>
        <Input id="pw-new" type="password" autoComplete="new-password" minLength={MIN_LENGTH} value={next} onChange={e => setNext(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pw-repeat">New password again</Label>
        <Input id="pw-repeat" type="password" autoComplete="new-password" value={repeat} onChange={e => setRepeat(e.target.value)} />
      </div>
      {(problem || error) && <p role="alert" className="text-xs text-danger">{problem ?? error}</p>}
      <p className="text-2xs text-text-muted">Your other sessions are signed out when the password changes.</p>
      <Button type="submit" disabled={busy || !current || !next || next !== repeat || !!problem}>
        {busy ? 'Saving…' : submitLabel}
      </Button>
    </form>
  )
}
