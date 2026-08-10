/**
 * Mic controls: start/stop, level meter, speech/gate flags, latency,
 * barge-in toggle, device pickers.
 */
import { useEffect, useState } from 'react'
import { Download, FileAudio, Mic, Play, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { IS_IOS, LS, session } from '@/lib/realtime/session'
import { useStore } from '@/store'
import { cn } from '@/lib/utils'

const DEFAULT_SENTINEL = '__default__'

function useDevices() {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [spks, setSpks] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const refresh = async () => {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices()
        const real = (d: MediaDeviceInfo) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications'
        setMics(devs.filter((d) => d.kind === 'audioinput' && real(d)))
        setSpks(devs.filter((d) => d.kind === 'audiooutput' && real(d)))
      } catch {
        /* no permission yet */
      }
    }
    void refresh()
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refresh)
  }, [])
  return { mics, spks }
}

export function ControlsBar() {
  const { wsStatus, micOn, micLevel, speech, gated, latencyMs, lastAudioS } = useStore()
  const { mics, spks } = useDevices()
  const [barge, setBarge] = useState(session.bargeIn)
  const [direct, setDirect] = useState(session.outputMode === 'direct')
  const canSetSink = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype
  const connected = wsStatus === 'connected'

  const toggleMic = async () => {
    if (micOn) return session.stopMic()
    try {
      await session.startMic()
    } catch (err) {
      toast.error('Mic failed: ' + (err instanceof Error ? err.message : String(err)))
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border bg-card px-4 py-2.5">
      <Button
        onClick={() => void toggleMic()}
        disabled={!connected}
        variant={micOn ? 'destructive' : 'default'}
        className="max-sm:h-12 max-sm:flex-[1_1_100%] max-sm:text-base"
      >
        {micOn ? <Square /> : <Mic />}
        {micOn ? 'Stop mic' : 'Start mic'}
      </Button>

      <div className={cn('h-2 w-28 overflow-hidden rounded-full border border-border bg-secondary max-sm:flex-1', gated && 'opacity-40')} title="Mic level">
        <div
          className="h-full bg-gradient-to-r from-cyan-500 to-blue-600 transition-[width] duration-75"
          style={{ width: `${Math.min(100, micLevel * 100)}%` }}
        />
      </div>

      <span
        className={cn(
          'rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs font-semibold text-muted-foreground transition-all duration-150',
          speech && 'border-solid border-success bg-success/10 text-success',
        )}
      >
        {speech ? 'speech' : 'silence'}
      </span>
      {gated && (
        <span className="rounded-full border border-warning bg-warning/10 px-2.5 py-0.5 text-xs font-semibold text-warning">
          mic muted while speaking
        </span>
      )}

      <span className="text-xs text-muted-foreground">
        speech→audio <b className="font-semibold text-accent">{latencyMs === null ? '–' : `${latencyMs} ms`}</b>
      </span>

      {lastAudioS !== null && (
        <span className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => session.replayLast()}
            title="Replay through the WebAudio engine (same path as live audio)"
          >
            <Play />
            Engine ({lastAudioS.toFixed(1)}s)
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => session.replayLastAsWav()}
            title="Replay as a plain WAV through a bare <audio> element — no WebAudio, no MediaStream. If this sounds right and Engine sounds slow, the WebAudio output chain is the culprit."
          >
            <FileAudio />
            WAV
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => session.downloadLastAsWav()}
            title="Download last reply as WAV"
            aria-label="Download last reply as WAV"
          >
            <Download />
          </Button>
          <span className="text-[10px] text-muted-foreground">{session.audioDiagnostics()}</span>
        </span>
      )}

      <label
        className="flex items-center gap-2"
        title="ON (recommended on desktop): render audio straight to the speakers — clean playback, but the browser echo canceller loses its reference, so with Barge-in ON the assistant may hear itself. OFF: AEC-safe element routing, which Chromium time-stretches at stream start."
      >
        <Label>Direct output</Label>
        <Switch
          checked={direct}
          onCheckedChange={(on) => {
            setDirect(on)
            session.setOutputMode(on ? 'direct' : 'element')
          }}
        />
      </label>

      <label className="flex items-center gap-2" title="ON: talk over the assistant (full duplex). OFF: mic gated while the assistant speaks — required on iPhone, whose echo cancellation lets the assistant hear itself.">
        <Label>Barge-in</Label>
        <Switch
          checked={barge}
          onCheckedChange={(on) => {
            setBarge(on)
            session.setBargeIn(on)
          }}
        />
      </label>

      <label className="flex items-center gap-2 max-sm:w-full">
        <Label>Microphone</Label>
        <Select
          value={localStorage.getItem(LS.mic) || DEFAULT_SENTINEL}
          onValueChange={(v) => {
            localStorage.setItem(LS.mic, v === DEFAULT_SENTINEL ? '' : v)
            void session.restartMic().catch((e: unknown) => toast.error('Mic failed: ' + String(e)))
          }}
        >
          <SelectTrigger className="h-8 w-48 text-xs max-sm:flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT_SENTINEL}>Default microphone</SelectItem>
            {mics.map((d, i) => (
              <SelectItem key={d.deviceId} value={d.deviceId}>
                {d.label || `Microphone ${i + 1}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      {canSetSink && spks.length > 1 && (
        <label className="flex items-center gap-2 max-sm:w-full">
          <Label>Speaker</Label>
          <Select
            value={localStorage.getItem(LS.spk) || DEFAULT_SENTINEL}
            onValueChange={(v) => {
              localStorage.setItem(LS.spk, v === DEFAULT_SENTINEL ? '' : v)
              void session.applySink()
            }}
          >
            <SelectTrigger className="h-8 w-48 text-xs max-sm:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_SENTINEL}>Default speaker</SelectItem>
              {spks.map((d, i) => (
                <SelectItem key={d.deviceId} value={d.deviceId}>
                  {d.label || `Speaker ${i + 1}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      )}

      {IS_IOS && micOn && (
        <p className="w-full text-xs text-muted-foreground">
          If replies are quiet while the mic is on, iPhone may be routing audio to the earpiece — raise the volume or use headphones.
        </p>
      )}
    </div>
  )
}
