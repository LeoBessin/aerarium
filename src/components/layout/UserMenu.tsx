import { useNavigate } from 'react-router-dom'
import { ChevronsUpDown, LogOut, UserRound, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/** Who is signed in, with Profile, Users (admins) and Sign out. */
export function UserMenu({ drawer }: { drawer?: boolean }) {
  const { user, signOut } = useCurrentUser()
  const navigate = useNavigate()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex-1 min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left text-sm text-text-secondary hover:bg-surface-overlay transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-accent data-[state=open]:bg-surface-overlay',
          drawer && 'py-2',
        )}
        aria-label={`Signed in as ${user.username}. Open the user menu`}
      >
        <span className="h-6 w-6 shrink-0 rounded-full bg-accent/15 text-accent flex items-center justify-center text-xs font-semibold uppercase" aria-hidden>
          {user.username.slice(0, 1)}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block truncate text-text-primary">{user.username}</span>
          {user.role === 'admin' && <span className="block text-2xs text-text-muted">Admin</span>}
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-text-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuLabel>Signed in as {user.username}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => navigate('/settings#profile')}>
          <UserRound className="h-4 w-4" />
          Profile
        </DropdownMenuItem>
        {user.role === 'admin' && (
          <DropdownMenuItem onSelect={() => navigate('/settings#users')}>
            <Users className="h-4 w-4" />
            Users
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { void signOut() }}>
          <LogOut className="h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
