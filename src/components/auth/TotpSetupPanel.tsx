import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Copy } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { AuthError, type TotpSetup } from '@/lib/api'
import { errorMessage } from '@/lib/toast'

/** The secret as a QR code, drawn here: it never goes to a third-party service. */
function QrCode({ value }: { value: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    QRCode.toString(value, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' })
      .then(svg => { if (live) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`) })
      .catch(() => setSrc(null))
    return () => { live = false }
  }, [value])
  // Always dark on white, in both themes: scanners need the contrast
  return (
    <div className="h-44 w-44 rounded-md bg-white p-1 shrink-0">
      {src && <img src={src} alt="QR code for your authenticator app" className="h-full w-full [image-rendering:pixelated]" />}
    </div>
  )
}

interface Props {
  /** Gets a new secret (the sign-in setup, or the profile's "new authenticator"). */
  load: () => Promise<TotpSetup>
  /** Sends a code from the new secret; throws if it's wrong. */
  confirm: (code: string) => Promise<void>
  submitLabel?: string
}

/**
 * Setting up an authenticator app: scan the QR code (or type the key), then
 * enter a code it shows, which proves it was set up right before it's required.
 */
export function TotpSetupPanel({ load, confirm, submitLabel = 'Turn on' }: Props) {
  const [setup, setSetup] = useState<TotpSetup | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    load().then(setSetup).catch(e => setError(errorMessage(e, "Couldn't start the setup")))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await confirm(code.replace(/\s/g, ''))
    } catch (err) {
      setError(err instanceof AuthError || err instanceof Error ? err.message.replace(/ \(\d{3}\)$/, '') : 'That code didn’t work')
      setCode('')
      setBusy(false)
    }
  }

  async function copyKey() {
    if (!setup) return
    try {
      await navigator.clipboard.writeText(setup.secret)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* the key is selectable anyway */ }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <ol className="text-xs text-text-muted space-y-1 list-decimal pl-4">
        <li>Open an authenticator app (Aegis, 2FAS, Google Authenticator, 1Password, Bitwarden…).</li>
        <li>Scan this QR code, or enter the key by hand.</li>
        <li>Type the 6-digit code it shows.</li>
      </ol>
      <div className="flex flex-col sm:flex-row items-center gap-4">
        {setup ? <QrCode value={setup.uri} /> : <div className="h-44 w-44 rounded-md bg-surface-overlay animate-pulse shrink-0" />}
        <div className="space-y-1.5 min-w-0 w-full">
          <Label>Key</Label>
          <div className="flex items-center gap-1">
            <code className="flex-1 min-w-0 break-words rounded-md bg-surface-overlay px-2 py-1.5 font-mono text-xs text-text-primary select-all">
              {setup ? setup.secret.match(/.{1,4}/g)!.join(' ') : '…'}
            </code>
            <Button type="button" variant="ghost" size="icon" onClick={copyKey} aria-label="Copy the key" title={copied ? 'Copied' : 'Copy'}>
              <Copy className="h-3.5 w-3.5" />
            </Button>
          </div>
          <p className="text-2xs text-text-muted">Time-based, 6 digits, 30 seconds.</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="totp-setup-code">Code from the app</Label>
        <Input
          id="totp-setup-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          maxLength={7}
          placeholder="123456"
          value={code}
          onChange={e => setCode(e.target.value)}
          className="font-mono tracking-widest"
        />
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || !setup || code.replace(/\s/g, '').length !== 6}>
        {busy ? 'Checking…' : submitLabel}
      </Button>
    </form>
  )
}
