import { useSyncExternalStore } from 'react'
import { Toast, ToastAction, ToastClose, ToastProvider, ToastTitle, ToastViewport } from './toast'
import { closeToast, getToasts, subscribeToasts } from '@/lib/toast'

/** Renders the toasts raised through lib/toast. Mount once, near the root. */
export function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getToasts)
  return (
    <ToastProvider swipeDirection="right">
      {toasts.map(t => (
        <Toast
          key={t.id}
          variant={t.variant}
          duration={t.duration}
          // Error toasts interrupt screen readers; the rest wait their turn
          type={t.variant === 'error' ? 'foreground' : 'background'}
          onOpenChange={open => { if (!open) closeToast(t.id) }}
        >
          <ToastTitle className="flex-1 self-center">{t.title}</ToastTitle>
          {t.action && (
            <ToastAction altText={`${t.action.label}: ${t.title}`} onClick={t.action.onClick}>
              {t.action.label}
            </ToastAction>
          )}
          <ToastClose aria-label="Dismiss" />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  )
}
