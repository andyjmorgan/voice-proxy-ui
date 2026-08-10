/**
 * Playback engine tests — the scheduling/jitter logic that was previously
 * untestable inside the flat page, driven here by a fake clock.
 */
import { describe, expect, it } from 'vitest'
import { PlaybackEngine, PREBUFFER_S, SCHEDULE_FLOOR_S, type PlaybackContext } from './playback'
import { WIRE_RATE, bytesToBase64, floatToPcm16 } from './pcm'

interface Scheduled {
  at: number
  duration: number
  stopped: boolean
  onEnded: () => void
}

class FakeContext implements PlaybackContext {
  currentTime = 0
  sampleRate = WIRE_RATE
  scheduled: Scheduled[] = []
  timers: { fireAt: number; cb: () => void; cancelled: boolean }[] = []

  createBuffer(_ch: number, length: number, rate: number): AudioBuffer {
    const data = new Float32Array(length)
    return {
      length,
      sampleRate: rate,
      duration: length / rate,
      numberOfChannels: 1,
      getChannelData: () => data,
    } as unknown as AudioBuffer
  }

  schedule(buffer: AudioBuffer, at: number, onEnded: () => void) {
    const entry: Scheduled = { at, duration: buffer.duration, stopped: false, onEnded }
    this.scheduled.push(entry)
    return { stop: () => (entry.stopped = true) }
  }

  setTimer(delayS: number, cb: () => void) {
    const t = { fireAt: this.currentTime + delayS, cb, cancelled: false }
    this.timers.push(t)
    return () => (t.cancelled = true)
  }

  /** Advance the clock, firing ended callbacks and timers that elapse. */
  advance(dt: number) {
    this.currentTime += dt
    for (const t of this.timers) {
      if (!t.cancelled && t.fireAt <= this.currentTime) {
        t.cancelled = true
        t.cb()
      }
    }
    for (const s of this.scheduled) {
      if (!s.stopped && s.at + s.duration <= this.currentTime) {
        s.stopped = true
        s.onEnded()
      }
    }
  }
}

function chunkB64(seconds: number): string {
  return bytesToBase64(floatToPcm16(new Float32Array(Math.round(seconds * WIRE_RATE)).fill(0.1)))
}

describe('jitter prebuffer', () => {
  it('holds early chunks until PREBUFFER_S accumulates, then plays gapless', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)

    // Three 80ms chunks arriving at realtime pace (the drawn-out scenario)
    eng.pushDelta(chunkB64(0.08))
    expect(ctx.scheduled.length).toBe(0) // buffered, not scheduled
    ctx.advance(0.08)
    eng.pushDelta(chunkB64(0.08))
    expect(ctx.scheduled.length).toBe(0)
    ctx.advance(0.08)
    eng.pushDelta(chunkB64(0.08))
    // 240ms >= 200ms prebuffer → flushed as ONE merged region
    expect(ctx.scheduled.length).toBe(1)
    expect(ctx.scheduled[0].duration).toBeCloseTo(0.24, 5)
  })

  it('max-wait timer flushes a short trickle rather than holding forever', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)
    eng.pushDelta(chunkB64(0.05)) // below the prebuffer threshold
    expect(ctx.scheduled.length).toBe(0)
    ctx.advance(0.4) // past MAX_WAIT_S
    expect(ctx.scheduled.length).toBe(1)
    expect(ctx.scheduled[0].duration).toBeCloseTo(0.05, 5)
  })

  it('steady-state chunks schedule back-to-back with no inserted gaps', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)
    eng.pushDelta(chunkB64(PREBUFFER_S)) // fills prebuffer instantly
    // Fast producer: 5 more chunks while the head still plays
    for (let i = 0; i < 5; i++) eng.pushDelta(chunkB64(0.1))
    expect(ctx.scheduled.length).toBe(6)
    for (let i = 1; i < ctx.scheduled.length; i++) {
      const prev = ctx.scheduled[i - 1]
      expect(ctx.scheduled[i].at).toBeCloseTo(prev.at + prev.duration, 6)
    }
  })

  it('a fresh response after drain re-opens the prebuffer', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)
    eng.pushDelta(chunkB64(PREBUFFER_S))
    eng.endOfResponse()
    ctx.advance(1) // drain fully
    expect(eng.isIdle()).toBe(true)
    eng.pushDelta(chunkB64(0.08)) // next response's first trickle
    expect(ctx.scheduled.length).toBe(1) // still just the old one
  })
})

describe('carry and flush', () => {
  it('odd-byte deltas carry into the next chunk without corruption', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)
    const bytes = floatToPcm16(new Float32Array(Math.round(0.3 * WIRE_RATE)).fill(0.1))
    // Split on an odd boundary
    eng.pushDelta(bytesToBase64(bytes.subarray(0, 4801)))
    eng.pushDelta(bytesToBase64(bytes.subarray(4801)))
    ctx.advance(0.4)
    const total = ctx.scheduled.reduce((s, x) => s + x.duration, 0)
    expect(total).toBeCloseTo(0.3, 3) // every sample accounted for
  })

  it('flush stops scheduled audio, resets timeline, reopens gate', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)
    eng.pushDelta(chunkB64(0.5))
    expect(eng.audioActive()).toBe(true)
    eng.flush()
    expect(ctx.scheduled.every((s) => s.stopped)).toBe(true)
    expect(eng.audioActive()).toBe(false)
    // Next response schedules near now, not against the stale timeline
    eng.pushDelta(chunkB64(PREBUFFER_S))
    const last = ctx.scheduled[ctx.scheduled.length - 1]
    expect(last.at).toBeCloseTo(ctx.currentTime + SCHEDULE_FLOOR_S, 6)
  })

  it('gate hangover holds ~300ms after audio drains', () => {
    const ctx = new FakeContext()
    const eng = new PlaybackEngine(ctx)
    eng.pushDelta(chunkB64(PREBUFFER_S))
    expect(eng.audioActive()).toBe(true)
    ctx.advance(PREBUFFER_S + SCHEDULE_FLOOR_S + 0.01) // fully played
    expect(eng.audioActive()).toBe(true) // inside hangover
    ctx.advance(0.35)
    expect(eng.audioActive()).toBe(false)
  })
})
