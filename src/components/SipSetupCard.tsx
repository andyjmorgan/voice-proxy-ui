import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Phone, ChevronDown, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

export function SipSetupCard() {
  const [open, setOpen] = useState(false)
  const profile = new URL('/linphone.xml', window.location.origin).href
  return <Card className="px-4 py-2">
    <button type="button" className="flex min-h-10 w-full items-center gap-3 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Phone className="size-4 text-muted-foreground" />
      <span className="text-[13px] font-semibold">Call from Linphone</span>
      <span className="ml-auto text-xs text-muted-foreground">SIP · Jane</span>
      <ChevronDown className="size-4 text-muted-foreground" />
    </button>
    {open && <div className="space-y-4 pb-3 pt-2 text-sm">
      <p className="text-muted-foreground">Use the free Linphone iOS app for a private voice call. Gemma + Pocket/Jane, with no phone number or per-minute API charge.</p>
      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="shrink-0 space-y-2">
          <QRCodeSVG value={profile} size={176} marginSize={4} title="Linphone setup profile QR code" />
          <p className="max-w-48 text-xs text-muted-foreground">Scan with Linphone’s account setup scanner.</p>
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt className="text-muted-foreground">Server</dt><dd className="break-all font-mono">sip.donkeywork.dev:5061</dd>
            <dt className="text-muted-foreground">Username</dt><dd className="font-mono">andy</dd>
            <dt className="text-muted-foreground">Transport</dt><dd>TLS</dd>
            <dt className="text-muted-foreground">Encryption</dt><dd>SRTP · mandatory</dd>
            <dt className="text-muted-foreground">Dial</dt><dd className="font-mono">700</dd>
          </dl>
          <p className="text-xs text-muted-foreground">Password: use the <code>voice-sip-linphone</code> credential in DonkeyWork Vault. The QR code contains no password.</p>
          <p className="text-xs text-muted-foreground">The profile configures the first SIP account and encryption settings. Use it on a fresh setup; if you already have accounts, enter the details manually. After import, enter the SIP password in account settings.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(profile).then(() => toast.success('Setup URL copied')).catch(() => toast.error('Could not copy URL')) }}><Copy className="mr-2 size-4" />Copy setup URL</Button>
            <a className="inline-flex items-center text-sm text-primary underline" href="sips:700@sip.donkeywork.dev:5061">Call 700</a>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Manual setup: Settings → Advanced settings → Advanced calls settings → SRTP, Media encryption mandatory. Use the back arrows all the way out of Settings before calling. Prefer G.722 audio; disable video.</p>
    </div>}
  </Card>
}
