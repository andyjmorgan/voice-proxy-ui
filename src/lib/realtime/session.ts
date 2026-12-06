import { wireVoice } from './voices'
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
import { useStore } from '@/store'
import { isLocalModel, modelProtocol, modelUsesTurnPicker, modelUsesVoicePicker, resolveRealtimeModel, resolveTurnDetection, wireModel, type TurnDetection } from '@/lib/realtime/models'

export const LS = {
  out: 'rvp.out',
  voice: 'rvp.voice',
  url: 'rvp.url',
  model: 'rvp.model',
  key: 'rvp.key',
  theme: 'rvp.theme',
  mic: 'rvp.mic',
  spk: 'rvp.spk',
  barge: 'rvp.barge',
  turn: 'rvp.turn',
}

export const DEFAULT_URL = 'wss://realtime.andrewmorgan.ai'
// realtime.donkeywork.dev is retired: drop a saved URL on that host so the
// page falls back to the andrewmorgan.ai gateway.
if (typeof localStorage !== 'undefined' && /donkeywork\.dev/i.test(localStorage.getItem(LS.url) ?? '')) {
  localStorage.removeItem(LS.url)
}
export const IS_IOS =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

type ServerEvent = { type: string } & Record<string, unknown>

// GPT-Live's prompt template headings (live-prompting guide): the model reads
// these policies; the gateway's own Live stack ignores what it can't act on.
const LIVE_INSTRUCTIONS =
  'You are a friendly voice assistant. Be concise.\n\n' +
  'Backchannel policy: Use moderate backchannels. Acknowledge naturally without competing with the main response.\n\n' +
  'Interruption policy: Stop speaking when the user interrupts. Listen to what they say.\n\n' +
  'Delegation policy: Generate <|SpawnThinking|> when the request needs current information such as weather or news.'

/** The Live endpoint next to a Realtime URL: same host, /v1/live/sessions. */
/** The gateway's root: the URL box holds the gateway, not an endpoint (a
 *  stored URL from before, ending in /v1/realtime, still works). */
function endpoint(gateway: string, path: string): URL {
  const url = new URL(gateway.trim())
  url.pathname = url.pathname.replace(/\/v1\/(realtime|live\/sessions)\/?$/, '').replace(/\/+$/, '') + path
  url.search = ''
  url.hash = ''
  return url
}

export function realtimeURL(gateway: string, model: string): string {
  const url = endpoint(gateway, '/v1/realtime')
  url.searchParams.set('model', model)
  return url.toString()
}

export function liveURL(gateway: string): string {
  return endpoint(gateway, '/v1/live/sessions').toString()
}

class SessionController {
  private ws: WebSocket | null = null
  private playback: PlaybackEngine | null = null
  private playCtx: AudioContext | null = null
  private playEl: HTMLAudioElement | null = null
  private capture: CaptureEngine | null = null
  private currentResponseKey = 'r_boot'
  private speechStoppedAt = 0
  private responseCreateAt = 0
  private latencyShown = false
  // Live protocol: one continuous conversation, transcripts as fragments
  private live = false
  private liveStarted = false
  private liveSpeaker: 'user' | 'assistant' | null = null
  private liveTurnN = 0
  private liveTurnKey = ''
  private delegationTurn = new Map<string, string>()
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
    const model = resolveRealtimeModel(localStorage.getItem(LS.model))
    const key = (localStorage.getItem(LS.key) ?? '').trim()
    if (!key && !isLocalModel(model)) return
    void this.unlockAudio()
    this.live = modelProtocol(model) === 'live'
    this.liveStarted = false
    this.liveSpeaker = null
    this.delegationTurn.clear()
    let url: string
    try {
      url = this.live ? liveURL(base) : realtimeURL(base, model)
    } catch {
      this.store.setWsStatus('error')
      return
    }
    this.store.setWsStatus('connecting')
    try {
      this.ws = new WebSocket(url, key ? ['realtime', 'openai-insecure-api-key.' + key] : ['realtime'])
    } catch {
      this.store.setWsStatus('error')
      return
    }
    this.ws.onopen = () => {
      this.store.setWsStatus('connected')
      if (this.live) {
        this.sendLiveStart(model)
        return
      }
      this.sendVoice()
      this.sendTurnDetection()
    }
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
    if (this.live && this.connected) {
      // graceful: the server answers session.closed (final usage), then closes
      this.send({ type: 'session.close' })
      const ws = this.ws
      setTimeout(() => ws?.close(1000, 'bye'), 2000)
    } else {
      this.ws?.close(1000, 'bye')
    }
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
      type === 'input_audio_buffer.append' || type === 'session.input_audio.append' ? { type, audio: `<${(ev.audio as string).length} b64 chars>` } : ev,
    )
  }

  /** Announce the selected voice (provider/preset) to the gateway. The
   * registry lives server-side; an unknown name falls back and the
   * session.updated echo shows what was actually applied. */
  sendVoice(): void {
    if (this.live) return // fixed at session.start
    const model = resolveRealtimeModel(localStorage.getItem(LS.model))
    if (!modelUsesVoicePicker(model)) return
    const voice = wireVoice(model, localStorage.getItem(LS.voice) ?? '')
    if (!voice) return
    this.send({ type: 'session.update', session: { audio: { output: { voice } } } })
  }

  setVoice(voice: string): void {
    if (voice) localStorage.setItem(LS.voice, voice)
    else localStorage.removeItem(LS.voice)
    this.sendVoice()
  }

  /** Pipeline only: Silero VAD + STT on the gateway, or the TYGER sidecar
   * (turn-taking + transcription in one model). Switchable mid-session; a
   * gateway without TYGER answers with an error event and stays on VAD. */
  sendTurnDetection(): void {
    if (this.live) return // Live has no turn detection settings
    const model = resolveRealtimeModel(localStorage.getItem(LS.model))
    if (!modelUsesTurnPicker(model)) return
    const type = resolveTurnDetection(localStorage.getItem(LS.turn))
    this.send({ type: 'session.update', session: { audio: { input: { turn_detection: { type } } } } })
  }

  /** Live: model, voice, instructions and delegation are fixed at startup.
   * Hosted web_search delegation; on the gateway's own stack its tools serve it. */
  private sendLiveStart(model: string): void {
    const stored = localStorage.getItem(LS.voice) ?? ''
    const voice = isLocalModel(model) && stored.includes('/') ? stored : 'marin'
    this.send({
      type: 'session.start',
      event_id: 'event_start',
      session: {
        model: wireModel(model),
        instructions: LIVE_INSTRUCTIONS,
        audio: { format: { type: 'audio/pcm', rate: WIRE_RATE }, output: { voice } },
        delegation: { type: 'responses', responses: { model: 'gpt-5.5', tools: [{ type: 'web_search' }], tool_choice: 'auto' } },
      },
    })
  }

  /** Live transcripts are timed fragments of one conversation: a change of
   * speaker opens a new turn (a backchannel is its own short turn). */
  private liveText(role: 'user' | 'assistant', delta: string): void {
    if (!delta) return
    if (this.liveSpeaker !== role) {
      this.liveSpeaker = role
      this.liveTurnKey = 'l' + ++this.liveTurnN
      delta = delta.trimStart()
    }
    this.store.appendTurnText(this.liveTurnKey, role, delta)
  }

  private assistantTurnKey(): string {
    if (this.liveSpeaker !== 'assistant') {
      this.liveSpeaker = 'assistant'
      this.liveTurnKey = 'l' + ++this.liveTurnN
    }
    return this.liveTurnKey
  }

  /** Delegated work (Responses events in response.event envelopes) as tool chips. */
  private handleLiveDelegation(delegationID: string, ev: ServerEvent): void {
    const store = this.store
    const key = this.delegationTurn.get(delegationID) ?? this.assistantTurnKey()
    this.delegationTurn.set(delegationID, key)
    const item = (ev.item ?? {}) as {
      id?: string; type?: string; name?: string; arguments?: string; output?: string; status?: string
      action?: { query?: string }
    }
    if (ev.type === 'response.output_item.added' && item.id && item.type !== 'reasoning' && item.type !== 'message') {
      store.upsertChip(key, item.id, () => undefined, item.type === 'web_search_call' ? 'web_search' : item.name)
    }
    if (ev.type === 'response.output_item.done' && item.id && item.type !== 'reasoning' && item.type !== 'message') {
      store.upsertChip(key, item.id, (c) => {
        c.status = item.status === 'failed' ? 'failed' : 'completed'
        if (item.action?.query) c.args = item.action.query
        else if (item.arguments) c.args = item.arguments
        if (item.output) c.output = item.output
      })
    }
  }

  setTurnDetection(type: TurnDetection): void {
    localStorage.setItem(LS.turn, type)
    this.sendTurnDetection()
  }

  /* ---------------- mic ---------------- */

  async startMic(): Promise<void> {
    const engine = this.ensurePlayback()
    this.capture = new CaptureEngine({
      onLevel: (l) => this.store.setMicLevel(Math.min(1, l * 3)),
      onBlock: (pcm) => {
        if (!this.connected) return
        if (this.live) {
          // Full duplex by design: no gating (the output stream never stops,
          // silence included), and nothing before session.started.
          if (this.liveStarted) this.send({ type: 'session.input_audio.append', audio: bytesToBase64(pcm) })
          return
        }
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
    if (this.live) {
      // Live typed input: a backend item, then continue the backend
      this.liveText('user', text)
      this.send({ type: 'response.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
      this.send({ type: 'response.create' })
      return
    }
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

  /* ---------------- server events ---------------- */

  private handleServerEvent(ev: ServerEvent): void {
    const store = this.store
    switch (ev.type) {
      case 'session.started':
        this.liveStarted = true
        break
      case 'session.output_audio.delta':
        if (ev.delta) this.ensurePlayback().pushDelta(ev.delta as string)
        break
      case 'session.input_transcript.delta':
        this.liveText('user', (ev.delta as string) ?? '')
        break
      case 'session.output_transcript.delta':
        this.liveText('assistant', (ev.delta as string) ?? '')
        break
      case 'session.delegation.created': {
        const d = (ev.delegation ?? {}) as { id?: string }
        if (d.id) this.delegationTurn.set(d.id, this.assistantTurnKey())
        break
      }
      case 'response.event':
        this.handleLiveDelegation(String(ev.delegation_id), (ev.event ?? {}) as ServerEvent)
        break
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
        if (ev.delta) engine.pushDelta(ev.delta as string)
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
        break
      case 'x.backchannel': {
        // TYGER ack ("mm-hm") over the user's turn: not a response, not
        // history. Played only into silence so it never cuts a reply.
        const engine = this.ensurePlayback()
        if (ev.audio && engine.isIdle()) engine.playImmediate(pcm16ToFloat(base64ToBytes(ev.audio as string)))
        store.upsertTurn('bc_' + Date.now(), 'assistant', (t) => {
          t.text = '↳ ' + ((ev.text as string) ?? '')
        })
        break
      }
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
