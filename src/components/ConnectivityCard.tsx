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
import { MODELS, TURN_DETECTIONS, isLocalModel, modelProtocol, modelUsesTurnPicker, modelUsesVoicePicker, resolveRealtimeModel, resolveTurnDetection } from '@/lib/realtime/models'
import { useStore } from '@/store'
import { cn } from '@/lib/utils'
import { ReferenceVoiceControl } from './ReferenceVoiceControl'

import { PROVIDER_LABELS, providersForModel, resolveVoice, voiceCatalogURL, type VoiceProvider } from '@/lib/realtime/voices'

export function ConnectivityCard() {
  const wsStatus = useStore((s) => s.wsStatus)
  const audioState = useStore((s) => s.audioState)
  const [open, setOpen] = useState(true)
  const [url, setUrl] = useState(localStorage.getItem(LS.url) ?? DEFAULT_URL)
  const [key, setKey] = useState(localStorage.getItem(LS.key) ?? '')
  const [model, setModel] = useState(() => {
    const resolved = resolveRealtimeModel(localStorage.getItem(LS.model))
    localStorage.setItem(LS.model, resolved)
    return resolved
  })
  const [voice, setVoice] = useState(localStorage.getItem(LS.voice) || '')
  const [turn, setTurn] = useState(() => resolveTurnDetection(localStorage.getItem(LS.turn)))
  const [catalog, setCatalog] = useState<VoiceProvider[]>([])
  const [catalogError, setCatalogError] = useState('')
  const [catalogRefresh, setCatalogRefresh] = useState(0)
  const providers = providersForModel(model, catalog).filter(p => key.trim() || p.id !== 'openai' || model.startsWith('gpt-realtime'))
  const selected = resolveVoice(model, !key.trim() && isLocalModel(model) && voice.startsWith('openai/') ? '' : voice, catalog)
  const [providerID, preset] = selected.split('/')
  const provider = providers.find(p => p.id === providerID)
  const active = wsStatus === 'connected' || wsStatus === 'connecting'

  useEffect(() => {
    const controller = new AbortController()
    setCatalog([])
    setCatalogError('')
    let endpoint: string
    try { endpoint = voiceCatalogURL(url) } catch { setCatalogError('Enter a valid gateway URL.'); return }
    fetch(endpoint, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = await response.json() as { providers: VoiceProvider[] }
        if (!Array.isArray(data.providers)) throw new Error('Invalid voice catalog')
        setCatalog(data.providers)
      })
      .catch(error => { if (!controller.signal.aborted) setCatalogError(`Voice catalog unavailable: ${String(error)}`) })
    return () => controller.abort()
  }, [url, catalogRefresh])

  useEffect(() => {
    if (selected && selected !== voice) {
      setVoice(selected)
      session.setVoice(selected)
    }
  }, [selected, voice])

  function chooseVoice(value: string) {
    setVoice(value)
    session.setVoice(value)
  }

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
            disabled={active}
            spellCheck={false}
            title="Gateway URL: Realtime and Live endpoints are derived from it"
            placeholder="wss://gateway-host"
            onChange={(e) => {
              setUrl(e.target.value)
              localStorage.setItem(LS.url, e.target.value)
            }}
          />
          <Input
            type="password"
            value={key}
            disabled={active}
            placeholder={isLocalModel(model) ? 'API key (optional for local voices)' : 'API key required'}
            autoComplete="off"
            title="API key (stored in localStorage only)"
            onChange={(e) => {
              setKey(e.target.value)
              localStorage.setItem(LS.key, e.target.value)
            }}
          />
          <div className="flex flex-wrap items-end gap-2">
            {modelUsesVoicePicker(model) && provider && (
              <>
                <div className="min-w-32 flex-1 space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor="tts-provider">Provider</label>
                  <Select value={providerID} disabled={active && (model.startsWith('gpt-realtime') || modelProtocol(model) === 'live')}
                    onValueChange={(id) => {
                      const next = providers.find(p => p.id === id)!
                      chooseVoice(`${id}/${next.default}`)
                    }}>
                    <SelectTrigger id="tts-provider" aria-label="TTS provider"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {providers.map(p => <SelectItem key={p.id} value={p.id}>{PROVIDER_LABELS[p.id] ?? p.id}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-32 flex-1 space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor="tts-voice">Voice</label>
                  <Select value={preset} disabled={active && (model.startsWith('gpt-realtime') || modelProtocol(model) === 'live')}
                    onValueChange={v => chooseVoice(`${providerID}/${v}`)}>
                    <SelectTrigger id="tts-voice" aria-label="TTS voice"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {provider.voices.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
            {modelUsesTurnPicker(model) && (
              <div className="min-w-32 flex-1 space-y-1">
                <label className="text-xs text-muted-foreground" htmlFor="turn-detection">Turns</label>
                <Select value={turn}
                  onValueChange={(v) => {
                    const next = resolveTurnDetection(v)
                    setTurn(next)
                    session.setTurnDetection(next)
                  }}>
                  <SelectTrigger id="turn-detection" aria-label="Turn detection"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TURN_DETECTIONS.map(t => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Select
              value={model}
              disabled={active}
              onValueChange={(v) => {
                setModel(v)
                localStorage.setItem(LS.model, v)
              }}
            >
              <SelectTrigger className="flex-1" aria-label="Conversation model">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {wsStatus === 'connected' || wsStatus === 'connecting' ? (
              <Button variant="outline" onClick={() => session.disconnect()}>
                Disconnect
              </Button>
            ) : (
              <Button onClick={() => session.connect()} disabled={(!key.trim() && !isLocalModel(model)) || (isLocalModel(model) && !provider?.voices.length)}>
                Connect
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Local Gemma calls need no key. Add a proxy API key for OpenAI voices, server tools, or voice uploads. Reconnect after changing the key.</p>
          {catalogError && isLocalModel(model) && <p className="text-xs text-warning">{catalogError}</p>}
          {provider?.error && <p className="text-xs text-warning">{provider.error}</p>}
          {isLocalModel(model) && <Button variant="ghost" size="sm" className="self-start" onClick={() => setCatalogRefresh(n => n + 1)}>Refresh voices</Button>}
          {providerID === 'pocket' && <ReferenceVoiceControl gateway={url} apiKey={key}
            available={provider?.reference_voices ?? false} disabled={active}
            onAdded={id => {
              setCatalog(current => current.map(p => p.id === 'pocket' ? { ...p, voices: [...new Set([...p.voices, id])].sort() } : p))
              chooseVoice(`pocket/${id}`)
            }} />}
          {provider && <p className="text-xs text-muted-foreground">
            {provider.streaming ? 'Streaming audio' : 'Buffered audio'}
            {providerID === 'pocket' && ' · English · CPU'}
            {providerID === 'supertonic' && ' · 31 languages · CPU · per-sentence'}
            {model.startsWith('gpt-realtime') && ' · Disconnect to change voice'}
          </p>}
        </div>
      )}
    </Card>
  )
}
