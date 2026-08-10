/**
 * Connectivity card: gateway URL, API key, model, connect/disconnect.
 * Collapses to a slim header row once connected; any drop re-expands it.
 */
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DEFAULT_URL, LS, session } from '@/lib/realtime/session'
import { useStore } from '@/store'
import { cn } from '@/lib/utils'

const MODELS = ['gemma-4-26b', 'gemma-4-e4b', 'gpt-realtime-mini']
// provider/preset names resolved by the gateway's TTS registry; the
// sentinel keeps the gateway's default engine untouched.
const DEFAULT_VOICE = '__default__'
const VOICES = [
  ['vibe/en-Emma_woman', 'Vibe · Emma'],
  ['vibe/en-Carter_man', 'Vibe · Carter'],
  ['vibe/en-Grace_woman', 'Vibe · Grace'],
  ['vibe/en-Davis_man', 'Vibe · Davis'],
  ['vibe7b/en-Alice_woman', 'Vibe-7B · Alice (slow, experimental)'],
  ['vibe7b/en-Carter_man', 'Vibe-7B · Carter (slow, experimental)'],
  ['kokoro/af_heart', 'Kokoro · Heart'],
] as const

export function ConnectivityCard() {
  const wsStatus = useStore((s) => s.wsStatus)
  const audioState = useStore((s) => s.audioState)
  const [open, setOpen] = useState(true)
  const [url, setUrl] = useState(localStorage.getItem(LS.url) ?? DEFAULT_URL)
  const [key, setKey] = useState(localStorage.getItem(LS.key) ?? '')
  const [model, setModel] = useState(localStorage.getItem(LS.model) ?? 'gemma-4-26b')
  const [voice, setVoice] = useState(localStorage.getItem(LS.voice) || DEFAULT_VOICE)

  // connected → tuck away; drop/error → bring it back
  useEffect(() => {
    if (wsStatus === 'connected') setOpen(false)
    if (wsStatus === 'disconnected' || wsStatus === 'error') setOpen(true)
  }, [wsStatus])

  const statusVariant =
    wsStatus === 'connected' ? 'success' : wsStatus === 'connecting' ? 'warning' : wsStatus === 'error' ? 'destructive' : 'default'

  return (
    <Card className="px-4 py-2">
      <button
        type="button"
        className="flex min-h-10 w-full items-center gap-3 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="text-[13px] font-semibold">Connectivity</span>
        <Badge variant={statusVariant}>
          <span className={cn('size-2 rounded-full', {
            'bg-success': wsStatus === 'connected',
            'bg-warning animate-pulse': wsStatus === 'connecting',
            'bg-destructive': wsStatus === 'error',
            'bg-muted-foreground': wsStatus === 'disconnected',
          })} />
          {wsStatus}
        </Badge>
        <span className={cn('text-xs', audioState === 'running' ? 'text-success' : 'text-warning')}>
          {audioState === 'running' ? '🔊 running' : `🔇 ${audioState}`}
        </span>
        {!open && <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{model}</span>}
        <ChevronDown className={cn('ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200', !open && '-rotate-90')} />
      </button>

      {open && (
        <div className="flex flex-col gap-2.5 pb-2 pt-1">
          <Input
            value={url}
            spellCheck={false}
            title="Gateway WebSocket URL"
            onChange={(e) => {
              setUrl(e.target.value)
              localStorage.setItem(LS.url, e.target.value)
            }}
          />
          <Input
            type="password"
            value={key}
            placeholder="API key"
            autoComplete="off"
            title="API key (stored in localStorage only)"
            onChange={(e) => {
              setKey(e.target.value)
              localStorage.setItem(LS.key, e.target.value)
            }}
          />
          <div className="flex gap-2">
            <Select
              value={voice}
              onValueChange={(v) => {
                setVoice(v)
                session.setVoice(v === DEFAULT_VOICE ? '' : v)
              }}
            >
              <SelectTrigger className="flex-1" title="TTS voice (gateway registry; applies live mid-session)">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT_VOICE}>Default voice</SelectItem>
                {VOICES.map(([v, label]) => (
                  <SelectItem key={v} value={v}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={model}
              onValueChange={(v) => {
                setModel(v)
                localStorage.setItem(LS.model, v)
              }}
            >
              <SelectTrigger className="flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODELS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {wsStatus === 'connected' || wsStatus === 'connecting' ? (
              <Button variant="outline" onClick={() => session.disconnect()}>
                Disconnect
              </Button>
            ) : (
              <Button onClick={() => session.connect()} disabled={!key.trim()}>
                Connect
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}
