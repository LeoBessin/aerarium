import { useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'

interface Props {
  codes: string[]
  username: string
  onDone: () => void
  doneLabel?: string
}

/** Recovery codes, shown this once: the server keeps only their hashes. */
export function RecoveryCodes({ codes, username, onDone, doneLabel = 'Continue' }: Props) {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const text = `Aerarium recovery codes for ${username}\nEach code works once, in place of a code from your authenticator app.\n\n${codes.join('\n')}\n`

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* the codes are selectable anyway */ }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `aerarium-recovery-codes-${username}.txt`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-text-muted">
        If you lose your phone, each of these codes lets you sign in once instead of a code from the app.
        Keep them somewhere safe, like a password manager. <span className="text-text-secondary">They won't be shown again.</span>
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border border-border bg-surface-overlay p-3 font-mono text-sm text-text-primary select-all">
        {codes.map(c => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          <Copy className="h-3.5 w-3.5" />
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={download}>
          <Download className="h-3.5 w-3.5" />
          Download
        </Button>
      </div>
      <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
        <Checkbox checked={saved} onCheckedChange={v => setSaved(v === true)} />
        I've saved these codes
      </label>
      <Button type="button" className="w-full" disabled={!saved} onClick={onDone}>{doneLabel}</Button>
    </div>
  )
}
