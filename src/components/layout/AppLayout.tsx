import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Coins, Menu, Plus } from 'lucide-react'
import { Sidebar } from './Sidebar'

interface Props {
  onLogout: () => void
}

/**
 * Sidebar on the left from md up. Below that, a top bar with a menu button
 * opens the same sidebar as a drawer (a Radix dialog: Esc and a tap outside
 * close it, focus stays inside while it's open).
 */
export function AppLayout({ onLogout }: Props) {
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()

  // Following a link closes the drawer
  useEffect(() => { setMenuOpen(false) }, [location.pathname])

  return (
    <div className="flex h-dvh bg-background text-text-primary overflow-hidden">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>
      <div className="hidden md:flex">
        <Sidebar onLogout={onLogout} />
      </div>

      <div className="flex flex-1 flex-col min-w-0">
        <header className="md:hidden flex items-center gap-2 px-2 h-12 border-b border-border bg-surface shrink-0">
          <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
            <DialogPrimitive.Trigger
              className="h-9 w-9 flex items-center justify-center rounded-md text-text-secondary hover:bg-surface-overlay focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-scrim-soft data-[state=open]:animate-in data-[state=open]:fade-in-0" />
              <DialogPrimitive.Content
                aria-describedby={undefined}
                className="fixed inset-y-0 left-0 z-50 shadow-2xl data-[state=open]:animate-in data-[state=open]:slide-in-from-left-full duration-200 focus:outline-none"
              >
                <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
                <Sidebar onLogout={onLogout} drawer />
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
          <span className="flex items-center gap-2">
            <span className="h-6 w-6 rounded-md bg-accent flex items-center justify-center" aria-hidden>
              <Coins className="h-3.5 w-3.5 text-white" />
            </span>
            <span className="text-sm font-semibold tracking-tight">Aerarium</span>
          </span>
          <Link
            to="/transactions?new=1"
            className="ml-auto h-9 w-9 flex items-center justify-center rounded-md bg-accent text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            aria-label="Add a transaction"
          >
            <Plus className="h-5 w-5" />
          </Link>
        </header>

        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto focus:outline-none">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
