import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { voiceCatalogURL } from '@/lib/realtime/voices'

export function ReferenceVoiceControl({ gateway, apiKey, available, disabled, onAdded }: {
  gateway: string; apiKey: string; available: boolean; disabled: boolean; onAdded: (id: string) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function addVoice() {
    if (!file) return
    if (file.size > 6 * 1024 * 1024) { setMessage('Choose a WAV file smaller than 6 MiB.'); return }
    setBusy(true); setMessage('')
    try {
      const endpoint = new URL(voiceCatalogURL(gateway) + '/pocket')
      endpoint.searchParams.set('name', name)
      const response = await fetch(endpoint, {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'audio/wav' }, body: file,
      })
      const text = await response.text()
      let data: { id?: string; detail?: string } = {}
      try { data = JSON.parse(text) } catch { /* gateway errors may be plain text */ }
      if (!response.ok || !data.id) throw new Error(data.detail ?? (text || `HTTP ${response.status}`))
      onAdded(data.id)
      setMessage(`Added ${name}. It is selected and available across the office nodes.`)
      setName(''); setFile(null)
      if (fileInput.current) fileInput.current.value = ''
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not add this voice.')
    } finally { setBusy(false) }
  }
  return (
    <details className="rounded-xl border border-border p-3 text-sm">
      <summary className="cursor-pointer text-foreground">Add reference voice</summary>
      <div className="mt-3 space-y-2">
        <p className="text-xs text-muted-foreground">Use a clear 1–30 second recording in 16-bit PCM WAV format.</p>
        {!available && <p className="text-xs text-warning">Adding reference voices is unavailable on this server.</p>}
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Reference voice name" placeholder="Voice name, e.g. my-voice" value={name}
            disabled={!available || disabled || busy}
            onChange={event => setName(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0,48))}
            className="min-w-40 flex-1" />
          <Input ref={fileInput} aria-label="Reference voice WAV" type="file" accept=".wav,audio/wav"
            disabled={!available || disabled || busy} className="min-w-48 flex-1"
            onChange={event => setFile(event.target.files?.[0] ?? null)} />
          <Button variant="outline" disabled={!available || disabled || busy || !apiKey.trim() || !file || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(name)} onClick={addVoice}>
            {busy ? 'Adding voice…' : 'Add voice'}
          </Button>
        </div>
        {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      </div>
    </details>
  )
}
