/**
 * Realtime session controller: owns the WebSocket, the capture and playback
 * engines, and folds server events into the store. React components only
 * dispatch user intent at this module and render the store.
 *
 * Auth follows the browser convention: Sec-WebSocket-Protocol entries
 * ["realtime", "openai-insecure-api-key.<key>"].
 */

import { CaptureEngine } from '@/lib/audio/capture'
import { PlaybackEngine, browserPlaybackContext } from '@/lib/audio/playback'
import { WIRE_RATE, base64ToBytes, bytesToBase64, pcm16ToFloat } from '@/lib/audio/pcm'
import { pcm16ToWav } from '@/lib/audio/wav'
import { useStore } from '@/store'

export const LS = {
  lastAudio: 'rvp.lastAudio',
  out: 'rvp.out',
  url: 'rvp.url',
  model: 'rvp.model',
  key: 'rvp.key',
  theme: 'rvp.theme',
  mic: 'rvp.mic',
  spk: 'rvp.spk',
  barge: 'rvp.barge',
}

export const DEFAULT_URL = 'wss://realtime.donkeywork.dev/v1/realtime'
export const IS_IOS =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

type ServerEvent = { type: string } & Record<string, unknown>

class SessionController {
  private ws: WebSocket | null = null
  private playback: PlaybackEngine | null = null
  private playCtx: AudioContext | null = null
  private playEl: HTMLAudioElement | null = null
  private capture: CaptureEngine | null = null
  private currentResponseKey = 'r_boot'
  private speechStoppedAt = 0
  private responseCreateAt = 0
  private responsePcm: Uint8Array[] = []
  private wavEl: HTMLAudioElement | null = null
  private latencyShown = false
  bargeIn = localStorage.getItem(LS.barge) === null ? !IS_IOS : localStorage.getItem(LS.barge) === '1'
  // Output route: 'direct' renders cleanly but gives the echo canceller no
  // reference; 'element' is AEC-safe but Chromium stretches stream starts.
  // Default: direct on desktop (quality), element on iOS (AEC is critical).
  outputMode: 'direct' | 'element' =
    (localStorage.getItem(LS.out) as 'direct' | 'element' | null) ?? (IS_IOS ? 'element' : 'direct')

  private get store() {
    return useStore.getState()
  }

  /* ---------------- audio output plumbing (AEC via media element) -------- */

  attachAudioElement(el: HTMLAudioElement): void {
    this.playEl = el
  }

  private ensurePlayback(): PlaybackEngine {
    if (!this.playCtx || this.playCtx.state === 'closed') {
      // Desktop: run the context AT the wire rate so speech is never
      // buffer-resampled (Chromium's AudioBufferSourceNode resamples with
      // linear interpolation - audibly tinny); the browser's output stage
      // converts 24k -> device rate with a proper filter, same as WAV
      // playback. iOS keeps the default rate: forcing 24000 silently
      // produces no output there (48k hardware).
      try {
        this.playCtx = IS_IOS ? new AudioContext() : new AudioContext({ sampleRate: WIRE_RATE })
      } catch {
        this.playCtx = new AudioContext()
      }
      const dest = this.playCtx.createMediaStreamDestination()
      if (this.playEl) {
        this.playEl.srcObject = dest.stream
        this.playEl.play().catch(() => this.updateAudioState())
      }
      const ctx = this.playCtx
      this.playback = new PlaybackEngine(
        browserPlaybackContext(ctx, () => (this.outputMode === 'direct' ? ctx.destination : dest)),
      )
      this.playCtx.onstatechange = () => this.updateAudioState()
      this.applySink()
    }
    if (this.playCtx.state === 'suspended') void this.playCtx.resume().then(() => this.updateAudioState())
    this.updateAudioState()
    return this.playback as PlaybackEngine
  }

  /** Call from a real user gesture: resumes ctx AND plays the element (iOS). */
  async unlockAudio(): Promise<void> {
    this.ensurePlayback()
    try {
      await this.playCtx?.resume()
    } catch {
      /* gesture may be needed */
    }
    try {
      await this.playEl?.play()
    } catch {
      /* banner will surface it */
    }
    this.updateAudioState()
  }

  async applySink(): Promise<void> {
    const el = this.playEl as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null
    const id = localStorage.getItem(LS.spk) ?? ''
    if (!el?.setSinkId || !id) return
    try {
      await el.setSinkId(id)
    } catch {
      /* device gone; default output */
    }
  }

  setOutputMode(mode: 'direct' | 'element'): void {
    this.outputMode = mode
    localStorage.setItem(LS.out, mode)
    this.updateAudioState()
  }

  private updateAudioState(): void {
    const st = this.playCtx?.state ?? 'none'
    const elOk = this.outputMode === 'direct' || (!!this.playEl?.srcObject && !this.playEl.paused)
    const ok = st === 'running' && elOk
    this.store.setAudioState(ok ? 'running' : st === 'none' ? 'no audio ctx' : st !== 'running' ? st : 'output paused')
  }

  audioBlocked(): boolean {
    return this.store.audioState !== 'running' && this.ws !== null
  }

  /* ---------------- connection ---------------- */

  connect(): void {
    const base = (localStorage.getItem(LS.url) ?? DEFAULT_URL).trim()
    const model = localStorage.getItem(LS.model) ?? 'gemma-4-26b'
    const key = (localStorage.getItem(LS.key) ?? '').trim()
    if (!key) return
    void this.unlockAudio()
    const url = base + (base.includes('?') ? '&' : '?') + 'model=' + encodeURIComponent(model)
    this.store.setWsStatus('connecting')
    try {
      this.ws = new WebSocket(url, ['realtime', 'openai-insecure-api-key.' + key])
    } catch {
      this.store.setWsStatus('error')
      return
    }
    this.ws.onopen = () => this.store.setWsStatus('connected')
    this.ws.onclose = (e) => {
      this.store.setWsStatus(e.code === 1000 ? 'disconnected' : 'error')
      this.store.logEvent('in', 'ws.close', { code: e.code, reason: e.reason || '(auth failures close before open)' })
      this.stopMic()
      this.playback?.flush()
      this.ws = null
    }
    this.ws.onmessage = (m) => {
      let ev: ServerEvent
      try {
        ev = JSON.parse(m.data as string) as ServerEvent
      } catch {
        return
      }
      this.store.logEvent('in', ev.type ?? '?', ev)
      this.handleServerEvent(ev)
    }
  }

  disconnect(): void {
    this.ws?.close(1000, 'bye')
    this.stopMic()
    this.playback?.flush()
    this.store.setWsStatus('disconnected')
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  private send(ev: Record<string, unknown>): void {
    if (!this.connected) return
    this.ws?.send(JSON.stringify(ev))
    const type = ev.type as string
    this.store.logEvent(
      'out',
      type,
      type === 'input_audio_buffer.append' ? { type, audio: `<${(ev.audio as string).length} b64 chars>` } : ev,
    )
  }

  /* ---------------- mic ---------------- */

  async startMic(): Promise<void> {
    const engine = this.ensurePlayback()
    this.capture = new CaptureEngine({
      onLevel: (l) => this.store.setMicLevel(Math.min(1, l * 3)),
      onBlock: (pcm) => {
        if (!this.connected) return
        // Half-duplex: with barge-in off, drop frames while the assistant
        // speaks (capture keeps running so the meter stays live).
        if (!this.bargeIn && engine.audioActive()) {
          this.store.setGated(true)
          return
        }
        this.store.setGated(false)
        this.send({ type: 'input_audio_buffer.append', audio: bytesToBase64(pcm) })
      },
    })
    await this.capture.start(localStorage.getItem(LS.mic) ?? '')
    this.store.setMicOn(true)
    await this.unlockAudio()
  }

  stopMic(): void {
    this.capture?.stop()
    this.capture = null
    this.store.setMicOn(false)
    this.store.setMicLevel(0)
    this.store.setGated(false)
    this.store.setSpeech(false)
  }

  async restartMic(): Promise<void> {
    if (this.capture) {
      this.stopMic()
      await this.startMic()
    }
  }

  setBargeIn(on: boolean): void {
    this.bargeIn = on
    localStorage.setItem(LS.barge, on ? '1' : '0')
    this.store.setGated(false)
  }

  /* ---------------- typed turns ---------------- */

  sendText(text: string): void {
    if (!text.trim() || !this.connected) return
    this.store.upsertTurn('text_' + Date.now(), 'user', (t) => {
      t.text = text
    })
    this.send({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
    })
    this.responseCreateAt = performance.now()
    this.latencyShown = false
    this.send({ type: 'response.create' })
  }

  /* ---------------- last-response capture / replay ---------------- */

  /** Persist the response's raw PCM so it can be replayed as one gapless
   * buffer — a pacing-vs-bytes diagnostic (and survives reload). */
  private saveLastResponseAudio(): void {
    if (this.responsePcm.length === 0) return
    let total = 0
    for (const c of this.responsePcm) total += c.length
    const all = new Uint8Array(total)
    let off = 0
    for (const c of this.responsePcm) {
      all.set(c, off)
      off += c.length
    }
    this.responsePcm = []
    try {
      localStorage.setItem(LS.lastAudio, bytesToBase64(all))
    } catch {
      localStorage.removeItem(LS.lastAudio) // quota: better absent than stale
    }
    useStore.getState().setLastAudioS(total / 2 / WIRE_RATE)
  }

  /** Duration (s) of the stored last response, if any. */
  restoreLastAudio(): void {
    const b64 = localStorage.getItem(LS.lastAudio)
    if (b64) useStore.getState().setLastAudioS(b64.length * 0.75 / 2 / WIRE_RATE)
  }

  /** Replay the stored last response as ONE contiguous buffer through the
   * same AEC output path. Clean replay = bytes fine, pacing broken;
   * warped replay = bytes warped upstream. */
  replayLast(): void {
    const b64 = localStorage.getItem(LS.lastAudio)
    if (!b64) return
    const engine = this.ensurePlayback()
    void this.unlockAudio()
    engine.playImmediate(pcm16ToFloat(base64ToBytes(b64)))
  }

  /** Replay via a plain <audio src=wav> — NO WebAudio, NO MediaStream.
   * A/B against replayLast(): if this sounds right and the engine replay
   * is slow, the WebAudio→MediaStream output chain is the culprit. */
  replayLastAsWav(): void {
    const b64 = localStorage.getItem(LS.lastAudio)
    if (!b64) return
    // Single player: a second click restarts instead of overlapping
    if (this.wavEl) {
      this.wavEl.pause()
      if (this.wavEl.src.startsWith('blob:')) URL.revokeObjectURL(this.wavEl.src)
      this.wavEl = null
    }
    const url = URL.createObjectURL(pcm16ToWav(base64ToBytes(b64)))
    const el = new Audio(url)
    el.onended = () => {
      URL.revokeObjectURL(url)
      if (this.wavEl === el) this.wavEl = null
    }
    this.wavEl = el
    void el.play()
  }

  downloadLastAsWav(): void {
    const b64 = localStorage.getItem(LS.lastAudio)
    if (!b64) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(pcm16ToWav(base64ToBytes(b64)))
    a.download = 'last-reply.wav'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  /** Output-chain facts for the diagnostics row. */
  audioDiagnostics(): string {
    const base = this.playCtx ? `ctx ${this.playCtx.sampleRate} Hz, ${this.playCtx.state}` : 'no ctx'
    return `${base}, out=${this.outputMode}`
  }

  /* ---------------- server events ---------------- */

  private handleServerEvent(ev: ServerEvent): void {
    const store = this.store
    switch (ev.type) {
      case 'input_audio_buffer.speech_started': {
        store.setSpeech(true)
        // Barge-in: kill local audio — but only when something is actually
        // playing (spurious speech_started must not wedge the timeline).
        const pb = this.playback
        if (pb && !pb.isIdle()) pb.flush()
        break
      }
      case 'input_audio_buffer.speech_stopped':
        store.setSpeech(false)
        this.speechStoppedAt = performance.now()
        this.latencyShown = false
        break
      case 'input_audio_buffer.committed':
        if (ev.item_id) {
          store.upsertTurn('u_' + String(ev.item_id), 'user', (t) => {
            t.text = t.text || '…transcribing'
            t.pending = true
          })
        }
        break
      case 'conversation.item.input_audio_transcription.completed':
        store.upsertTurn('u_' + String(ev.item_id), 'user', (t) => {
          t.text = (ev.transcript as string) || '(empty)'
          t.pending = false
        })
        break
      case 'response.created':
        this.currentResponseKey = 'r_' + ((ev.response as { id?: string })?.id ?? Date.now())
        break
      case 'response.output_item.added': {
        const item = (ev.item ?? {}) as { type?: string; id?: string; call_id?: string; name?: string }
        if (item.type === 'mcp_call' || item.type === 'function_call') {
          store.upsertChip(this.currentResponseKey, item.call_id ?? item.id ?? '?', () => undefined, item.name)
        }
        break
      }
      case 'response.mcp_call_arguments.delta':
        store.upsertChip(this.currentResponseKey, String(ev.item_id), (c) => {
          c.args += (ev.delta as string) ?? ''
        })
        break
      case 'response.mcp_call_arguments.done':
        store.upsertChip(this.currentResponseKey, String(ev.item_id), (c) => {
          try {
            c.args = JSON.stringify(JSON.parse(ev.arguments as string), null, 2)
          } catch {
            c.args = (ev.arguments as string) ?? c.args
          }
        })
        break
      case 'response.mcp_call.in_progress':
        store.upsertChip(this.currentResponseKey, String(ev.item_id), (c) => {
          c.status = 'in_progress'
        })
        break
      case 'response.mcp_call.completed':
        store.upsertChip(this.currentResponseKey, String(ev.item_id), (c) => {
          c.status = 'completed'
        })
        break
      case 'response.mcp_call.failed':
        store.upsertChip(this.currentResponseKey, String(ev.item_id), (c) => {
          c.status = 'failed'
        })
        break
      case 'response.output_item.done': {
        const item = (ev.item ?? {}) as { type?: string; id?: string; output?: string; error?: unknown }
        if (item.type === 'mcp_call' && item.id) {
          store.upsertChip(this.currentResponseKey, item.id, (c) => {
            if (item.output) c.output = item.output
            if (item.error) c.status = 'failed'
          })
        }
        break
      }
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta':
        store.appendTurnText(this.currentResponseKey, 'assistant', (ev.delta as string) ?? '')
        break
      case 'response.output_audio.delta':
      case 'response.audio.delta': {
        const engine = this.ensurePlayback()
        if (ev.delta) {
          engine.pushDelta(ev.delta as string)
          this.responsePcm.push(base64ToBytes(ev.delta as string))
        }
        if (!this.latencyShown) {
          const t0 = this.speechStoppedAt || this.responseCreateAt
          if (t0) {
            const ms = Math.round(performance.now() - t0)
            store.setLatency(ms)
            store.upsertTurn(this.currentResponseKey, 'assistant', (t) => {
              t.latencyMs = t.latencyMs ?? ms
            })
          }
          this.latencyShown = true
          this.speechStoppedAt = 0
          this.responseCreateAt = 0
        }
        break
      }
      case 'response.output_audio.done':
      case 'response.audio.done':
      case 'response.done':
        this.playback?.endOfResponse()
        this.saveLastResponseAudio()
        break
      case 'error': {
        const err = (ev.error ?? {}) as { message?: string }
        store.upsertTurn('err_' + Date.now(), 'assistant', (t) => {
          t.text = '⚠ ' + (err.message ?? JSON.stringify(ev.error))
          t.error = true
        })
        break
      }
    }
  }
}

export const session = new SessionController()
