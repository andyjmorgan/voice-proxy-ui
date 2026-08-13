/**
 * Assistant-audio playback engine.
 *
 * Responsibilities carried over from the flat tester, now testable:
 *  - AEC routing: audio exits through a MediaStreamDestination → <audio>
 *    element, NEVER ctx.destination — browser echo cancellation only treats
 *    media-element/WebRTC output as an echo reference, so this is what stops
 *    the mic hearing the assistant (Chrome + iOS Safari).
 *  - Odd-byte carry across base64 deltas (a split sample must not byte-shift
 *    the whole stream into static).
 *  - Resample 24k → context rate (forcing a 24k context silently produces no
 *    output on iOS Safari).
 *  - Barge-in flush; drain clamp so the next response never schedules
 *    against a stale future timeline.
 *  - JITTER BUFFER (new): the first chunks of a response are held until
 *    PREBUFFER_S of audio has accumulated (or MAX_WAIT_S has passed). Without
 *    this, early chunks arriving at ~realtime pace each get scheduled behind
 *    a 40 ms floor, inserting micro-gaps that make speech sound slow and
 *    drawn out until throughput catches up.
 *
 * The AudioContext/element plumbing is injected so unit tests can drive the
 * scheduling logic with a fake clock.
 */

import { WIRE_RATE, base64ToBytes, pcm16ToFloat } from './pcm'

export const PREBUFFER_S = 0.2
export const MAX_WAIT_S = 0.35
export const SCHEDULE_FLOOR_S = 0.04
const GATE_HANGOVER_S = 0.3

/** The subset of AudioContext the engine needs (mockable in tests). */
export interface PlaybackContext {
  currentTime: number
  sampleRate: number
  createBuffer(channels: number, length: number, rate: number): AudioBuffer
  schedule(buffer: AudioBuffer, at: number, onEnded: () => void): { stop(): void }
  /** Arm a callback for the prebuffer max-wait timeout. Returns cancel. */
  setTimer(delayS: number, cb: () => void): () => void
}

interface Pending {
  samples: Float32Array // at wire rate
}

export class PlaybackEngine {
  private ctx: PlaybackContext
  private carry: Uint8Array = new Uint8Array(0)
  private nextAt = 0
  private active = new Set<{ stop(): void }>()
  private pending: Pending[] = []
  private pendingSamples = 0
  private buffering = false
  private cancelTimer: (() => void) | null = null
  private gateUntil = 0
  /** Called when the first buffered chunk actually starts playing. */
  onPlaybackStart?: () => void

  constructor(ctx: PlaybackContext) {
    this.ctx = ctx
  }

  /** Feed one base64 PCM16 delta from the wire. */
  pushDelta(b64: string): void {
    const raw = base64ToBytes(b64)
    let bytes = new Uint8Array(this.carry.length + raw.length)
    bytes.set(this.carry)
    bytes.set(raw, this.carry.length)
    const usable = bytes.length & ~1 // keep sample-aligned
    this.carry = bytes.slice(usable)
    if (!usable) return
    const samples = pcm16ToFloat(bytes.subarray(0, usable))

    if (this.isIdle() && !this.buffering) {
      // Response start: open the jitter buffer instead of scheduling the
      // first trickle of chunks 40ms apart.
      this.buffering = true
      this.pending = []
      this.pendingSamples = 0
      this.cancelTimer = this.ctx.setTimer(MAX_WAIT_S, () => this.flushPending())
    }

    if (this.buffering) {
      this.pending.push({ samples })
      this.pendingSamples += samples.length
      if (this.pendingSamples / WIRE_RATE >= PREBUFFER_S) this.flushPending()
      return
    }
    this.scheduleSamples(samples)
  }

  /** End of a response's audio: clear carry and clamp the schedule cursor. */
  endOfResponse(): void {
    this.flushPending()
    this.carry = new Uint8Array(0)
    if (this.active.size === 0) {
      this.nextAt = Math.min(this.nextAt, this.ctx.currentTime)
    }
  }

  /** Replay a complete PCM clip immediately through the same output path
   * (single gapless buffer — bypasses chunk scheduling entirely, which is
   * exactly what makes it a pacing-vs-bytes diagnostic). */
  playImmediate(samples: Float32Array): void {
    this.flush()
    this.scheduleSamples(samples)
  }

  /** Barge-in: stop everything now and reset the timeline. */
  flush(): void {
    this.dropPending()
    for (const s of this.active) {
      try {
        s.stop()
      } catch {
        /* already stopped */
      }
    }
    this.active.clear()
    this.nextAt = 0
    this.carry = new Uint8Array(0)
    this.gateUntil = 0 // reopen the half-duplex gate immediately
  }

  /** True while assistant audio is playing or scheduled (drives mic gating). */
  audioActive(): boolean {
    const now = this.ctx.currentTime
    if (this.active.size > 0 || this.nextAt > now) {
      this.gateUntil = now + GATE_HANGOVER_S // hangover rides along
      return true
    }
    return now < this.gateUntil
  }

  /** Anything scheduled or currently audible? */
  isIdle(): boolean {
    return this.active.size === 0 && this.nextAt <= this.ctx.currentTime
  }

  private flushPending(): void {
    if (this.cancelTimer) {
      this.cancelTimer()
      this.cancelTimer = null
    }
    if (!this.buffering) return
    this.buffering = false
    const chunks = this.pending
    this.pending = []
    this.pendingSamples = 0
    if (chunks.length === 0) return
    // Concatenate so the buffered head plays as one gapless region
    let total = 0
    for (const c of chunks) total += c.samples.length
    const merged = new Float32Array(total)
    let off = 0
    for (const c of chunks) {
      merged.set(c.samples, off)
      off += c.samples.length
    }
    this.onPlaybackStart?.()
    this.scheduleSamples(merged)
  }

  private dropPending(): void {
    if (this.cancelTimer) {
      this.cancelTimer()
      this.cancelTimer = null
    }
    this.buffering = false
    this.pending = []
    this.pendingSamples = 0
  }

  private scheduleSamples(samples: Float32Array): void {
    // Buffers are created at the WIRE rate and the AudioBufferSourceNode
    // resamples internally (proper filtering). The previous hand-rolled
    // linear resample to ctx.sampleRate aliased high frequencies — "tinny".
    const buf = this.ctx.createBuffer(1, samples.length, WIRE_RATE)
    buf.getChannelData(0).set(samples)
    const startAt = Math.max(this.ctx.currentTime + SCHEDULE_FLOOR_S, this.nextAt)
    const handle = this.ctx.schedule(buf, startAt, () => {
      this.active.delete(handle)
      // Queue fully drained → clamp so the NEXT response never schedules
      // against a stale future timeline.
      if (this.active.size === 0) {
        this.nextAt = Math.min(this.nextAt, this.ctx.currentTime)
      }
    })
    this.active.add(handle)
    this.nextAt = startAt + samples.length / WIRE_RATE
  }
}

/** Real-browser PlaybackContext over an AudioContext.
 *
 * target() decides the output route per buffer:
 *  - the MediaStreamDestination (→ <audio> element): AEC-safe — the browser
 *    echo canceller uses element output as its reference — but Chromium's
 *    MediaStream→element playout eases in at stream start (time-stretch),
 *    the confirmed cause of "slow at the start, catches up" (2026-08-10)
 *  - ctx.destination: clean rendering, no AEC reference — pair with
 *    half-duplex gating (barge-in off) or headphones
 */
export function browserPlaybackContext(ctx: AudioContext, target: () => AudioNode): PlaybackContext {
  return {
    get currentTime() {
      return ctx.currentTime
    },
    get sampleRate() {
      return ctx.sampleRate
    },
    createBuffer: (ch, len, rate) => ctx.createBuffer(ch, len, rate),
    schedule(buffer, at, onEnded) {
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.connect(target())
      src.onended = onEnded
      src.start(at)
      return { stop: () => src.stop() }
    },
    setTimer(delayS, cb) {
      const id = setTimeout(cb, delayS * 1000)
      return () => clearTimeout(id)
    },
  }
}
