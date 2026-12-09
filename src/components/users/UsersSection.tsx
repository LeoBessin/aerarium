import { useEffect, useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { api } from '@/lib/api'
import { errorMessage, notify } from '@/lib/toast'
import type { PublicUser, UserRole } from '@/types'

const clean = (e: unknown, fallback: string) => errorMessage(e, fallback).replace(/ \(\d{3}\)$/, '')

type Pending =
  | { kind: 'password'; user: PublicUser }
  | { kind: 'totp'; user: PublicUser }
  | { kind: 'delete'; user: PublicUser }

/**
 * Admins: who can sign in. There's no sign-up page, so this is the only way
 * in for someone new. Each user's finances are separate; nobody, admins
 * included, sees anyone else's.
 */
export function UsersSection() {
  const { user: me, signOut } = useCurrentUser()
  const [users, setUsers] = useState<PublicUser[]>([])
  const [newName, setNewName] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRole, setNewRole] = useState<UserRole>('member')
  const [creating, setCreating] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = () => api.users.list().then(setUsers).catch(e => notify({ title: clean(e, "Couldn't load users"), variant: 'error' }))
  useEffect(() => { load() }, [])

  const replace = (u: PublicUser) => setUsers(prev => prev.map(x => (x.id === u.id ? u : x)))

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setCreating(true)
    try {
      const created = await api.users.create(newName, newPassword, newRole)
      setUsers(prev => [...prev, created].sort((a, b) => a.username.localeCompare(b.username)))
      notify({ title: `Created “${created.username}”. Give them their temporary password; they'll choose their own and set up two-factor at first sign-in.`, duration: 10_000 })
      setNewName(''); setNewPassword(''); setNewRole('member')
    } catch (err) {
      notify({ title: clean(err, "Couldn't create the user"), variant: 'error' })
    } finally {
      setCreating(false)
    }
  }

  async function change(u: PublicUser, patch: { role?: UserRole; disabled?: boolean }, done: string) {
    try {
      replace(await api.users.update(u.id, patch))
      notify({ title: done })
      // Demoted yourself: admin pages are gone, reload to drop them
      if (u.id === me.id && patch.role === 'member') window.location.replace('/settings')
      if (u.id === me.id && patch.disabled) await signOut()
    } catch (err) {
      notify({ title: clean(err, "Couldn't change that"), variant: 'error' })
    }
  }

  function open(p: Pending) {
    setPending(p)
    setInput('')
    setError(null)
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault()
    if (!pending) return
    setBusy(true)
    setError(null)
    try {
      const { user } = pending
      if (pending.kind === 'password') {
        replace(await api.users.setPassword(user.id, input))
        notify({ title: `Temporary password set for “${user.username}”. They were signed out and will choose a new one at next sign-in.`, duration: 10_000 })
      } else if (pending.kind === 'totp') {
        replace(await api.users.resetTotp(user.id))
        notify({ title: `“${user.username}” will set up a new authenticator at next sign-in.` })
      } else {
        await api.users.delete(user.id, input)
        setUsers(prev => prev.filter(x => x.id !== user.id))
        notify({ title: `Deleted “${user.username}” and all their data.` })
        if (user.id === me.id) return signOut()
      }
      setPending(null)
    } catch (err) {
      setError(clean(err, 'That didn’t work'))
    } finally {
      setBusy(false)
    }
  }

  const titles = { password: 'Set a temporary password', totp: 'Reset two-factor authentication', delete: 'Delete user' }

  return (
    <section id="users" className="space-y-3 scroll-mt-4">
      <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider">Users</h2>
      <p className="text-xs text-text-muted">
        Who can sign in. Each user has their own finances, backups and settings; nobody sees anyone else's, admins included.
      </p>

      <div className="rounded-md border border-border divide-y divide-border">
        {users.map(u => (
          <div key={u.id} className="flex items-center gap-3 px-3 py-2">
            <span className="h-6 w-6 shrink-0 rounded-full bg-surface-overlay text-text-secondary flex items-center justify-center text-xs font-semibold uppercase" aria-hidden>
              {u.username.slice(0, 1)}
            </span>
            <span className="flex-1 min-w-0">
              <span className={`block text-sm truncate ${u.disabled ? 'text-text-disabled line-through' : 'text-text-primary'}`}>
                {u.username}{u.id === me.id && <span className="text-text-muted"> (you)</span>}
              </span>
              <span className="flex flex-wrap gap-1 mt-0.5">
                {u.role === 'admin' && <Badge>Admin</Badge>}
                {u.disabled && <Badge color="rgb(var(--danger))">Disabled</Badge>}
                {u.mustChangePassword && <Badge color="rgb(var(--warning))">Temporary password</Badge>}
                {!u.totpEnabled && <Badge color="rgb(var(--warning))">Two-factor not set up</Badge>}
              </span>
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`Actions for ${u.username}`}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {u.role === 'member'
                  ? <DropdownMenuItem onSelect={() => change(u, { role: 'admin' }, `“${u.username}” is now an admin`)}>Make admin</DropdownMenuItem>
                  : <DropdownMenuItem onSelect={() => change(u, { role: 'member' }, `“${u.username}” is now a member`)}>Make member</DropdownMenuItem>}
                {u.disabled
                  ? <DropdownMenuItem onSelect={() => change(u, { disabled: false }, `“${u.username}” can sign in again`)}>Enable</DropdownMenuItem>
                  : <DropdownMenuItem onSelect={() => change(u, { disabled: true }, `“${u.username}” is disabled and was signed out`)}>Disable</DropdownMenuItem>}
                {u.id !== me.id && (
                  <>
                    <DropdownMenuItem onSelect={() => open({ kind: 'password', user: u })}>Set temporary password…</DropdownMenuItem>
                    <DropdownMenuItem disabled={!u.totpEnabled} onSelect={() => open({ kind: 'totp', user: u })}>Reset two-factor…</DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-danger data-[highlighted]:text-danger" onSelect={() => open({ kind: 'delete', user: u })}>
                  Delete…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
      </div>

      <form className="space-y-2 rounded-md border border-border p-3" onSubmit={create}>
        <p className="text-xs font-medium text-text-secondary">Add a user</p>
        <div className="flex flex-wrap gap-2">
          <Input
            className="flex-1 min-w-32"
            placeholder="Username"
            aria-label="New user's username"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={newName}
            onChange={e => setNewName(e.target.value)}
          />
          <Input
            className="flex-1 min-w-32"
            type="text"
            placeholder="Temp. password"
            aria-label="New user's temporary password"
            autoComplete="off"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
          />
          <Select value={newRole} onValueChange={v => setNewRole(v as UserRole)}>
            <SelectTrigger className="w-28" aria-label="New user's role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="member">Member</SelectItem>
              <SelectItem value="admin">Admin</SelectItem>
            </SelectContent>
          </Select>
          <Button type="submit" size="icon" aria-label="Add user" disabled={creating || !newName.trim() || newPassword.length < 8}>
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-2xs text-text-muted">
          At least 8 characters. They choose their own password and set up two-factor authentication the first time they sign in.
        </p>
      </form>

      <Dialog open={!!pending} onOpenChange={o => { if (!o && !busy) setPending(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{pending ? titles[pending.kind] : ''}</DialogTitle>
          </DialogHeader>
          {pending && (
            <form className="space-y-3" onSubmit={confirm}>
              {pending.kind === 'password' && (
                <>
                  <p className="text-sm text-text-secondary">
                    <span className="text-text-primary">{pending.user.username}</span> is signed out everywhere and must choose a new password at next sign-in.
                    Their two-factor authentication stays as it is.
                  </p>
                  <div className="space-y-1.5">
                    <Label htmlFor="temp-password">Temporary password</Label>
                    <Input id="temp-password" type="text" autoComplete="off" autoFocus value={input} onChange={e => setInput(e.target.value)} />
                  </div>
                </>
              )}
              {pending.kind === 'totp' && (
                <p className="text-sm text-text-secondary">
                  For a lost phone. <span className="text-text-primary">{pending.user.username}</span> is signed out everywhere,
                  their authenticator and recovery codes stop working, and they set up a new authenticator at next sign-in with their password.
                </p>
              )}
              {pending.kind === 'delete' && (
                <>
                  <p className="text-sm text-text-secondary">
                    Delete <span className="text-text-primary font-medium">{pending.user.username}</span>
                    {pending.user.id === me.id && ' (you)'}?
                    {' '}<span className="text-danger">All their data goes too: transactions, accounts, budgets, periods, recurring rules and backups.</span>
                    {' '}This can't be undone. To keep a copy, ask them to use Settings → Export first.
                  </p>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-username">Type <span className="font-mono">{pending.user.username}</span> to confirm</Label>
                    <Input id="confirm-username" autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus value={input} onChange={e => setInput(e.target.value)} />
                  </div>
                </>
              )}
              {error && <p role="alert" className="text-xs text-danger">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setPending(null)} disabled={busy}>Cancel</Button>
                <Button
                  type="submit"
                  variant={pending.kind === 'password' ? 'default' : 'danger'}
                  disabled={busy
                    || (pending.kind === 'password' && input.length < 8)
                    || (pending.kind === 'delete' && input.trim().toLowerCase() !== pending.user.username)}
                >
                  {busy ? 'Working…' : pending.kind === 'password' ? 'Set password' : pending.kind === 'totp' ? 'Reset two-factor' : 'Delete user and data'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
