import { NavLink } from 'react-router-dom'
import { LayoutDashboard, List, Calendar, Settings, Coins, LogOut, Sun, Moon, Monitor, Repeat, Wallet } from 'lucide-react'
import { cn } from '@/lib/utils'
import { api } from '@/lib/api'
import { useTheme } from '@/hooks/useTheme'

const THEME_ICON = { dark: Moon, light: Sun, system: Monitor }
const THEME_LABEL = { dark: 'Dark theme', light: 'Light theme', system: 'System theme' }

const nav = [
  { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/transactions', icon: List, label: 'Transactions' },
  { to: '/accounts', icon: Wallet, label: 'Accounts' },
  { to: '/recurring', icon: Repeat, label: 'Recurring' },
  { to: '/calendar', icon: Calendar, label: 'Calendar' },
]

interface Props {
  onLogout: () => void
  /** Phones show the sidebar as a drawer: it fills its container and has no fixed width. */
  drawer?: boolean
}

export function Sidebar({ onLogout, drawer }: Props) {
  const { preference, cycleTheme } = useTheme()
  const ThemeIcon = THEME_ICON[preference]

  async function handleLogout() {
    await api.auth.logout().catch(() => {})
    onLogout()
  }

  return (
    <aside className={cn('flex flex-col bg-surface border-r border-border shrink-0', drawer ? 'h-full w-64' : 'w-[220px] min-h-screen')}>
      {/* Logo */}
      <div className="flex items-center gap-2.5 px-4 py-4 border-b border-border">
        <div className="h-6 w-6 rounded-md bg-accent flex items-center justify-center">
          <Coins className="h-3.5 w-3.5 text-white" />
        </div>
        <span className="text-sm font-semibold text-text-primary tracking-tight">Aerarium</span>
      </div>

      {/* Nav */}
      <nav className="flex-1 p-2 space-y-0.5" aria-label="Main">
        {nav.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 px-3 py-1.5 rounded-md text-sm transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                drawer && 'py-2.5',
                isActive
                  ? 'bg-accent/10 text-accent'
                  : 'text-text-muted hover:bg-surface-overlay hover:text-text-secondary'
              )
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            {label}
          </NavLink>
        ))}
      </nav>

      {/* Bottom */}
      <div className="p-2 border-t border-border space-y-0.5">
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2.5 px-3 py-1.5 rounded-md text-sm transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-accent',
              drawer && 'py-2.5',
              isActive
                ? 'bg-accent/10 text-accent'
                : 'text-text-muted hover:bg-surface-overlay hover:text-text-secondary'
            )
          }
        >
          <Settings className="h-4 w-4 shrink-0" />
          Settings
        </NavLink>
        <div className="flex items-center gap-1">
          <button
            onClick={handleLogout}
            className="flex-1 flex items-center gap-2.5 px-3 py-1.5 rounded-md text-sm text-text-muted hover:bg-surface-overlay hover:text-text-secondary transition-colors"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            Lock
          </button>
          <button
            onClick={cycleTheme}
            title={`${THEME_LABEL[preference]} — click to change`}
            aria-label={`${THEME_LABEL[preference]}. Switch theme`}
            className="shrink-0 h-7 w-7 flex items-center justify-center rounded-md text-text-muted hover:bg-surface-overlay hover:text-text-secondary transition-colors"
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  )
}
