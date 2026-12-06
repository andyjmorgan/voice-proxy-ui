/**
 * App state (zustand): connection, events console, conversation view.
 *
 * The console-side rules mirror the flat tester: audio deltas and appends
 * aggregate ×N onto the latest row; everything else appends. Bounded at
 * MAX_EVENTS with drop-oldest.
 */

import { create } from 'zustand'

export const MAX_EVENTS = 2000

export type Dir = 'in' | 'out'

export interface ConsoleEvent {
  id: number
  ts: number
  dir: Dir
  type: string
  payload: unknown
  count: number
}

export interface ToolChip {
  itemId: string
  name: string
  status: 'in_progress' | 'completed' | 'failed'
  args: string
  output?: string
}

export interface Turn {
  key: string
  role: 'user' | 'assistant'
  text: string
  pending: boolean
  latencyMs?: number
  error?: boolean
  chips: ToolChip[]
}

export type WsStatus = 'disconnected' | 'connecting' | 'connected' | 'error'

const AGGREGATE = new Set(['response.output_audio.delta', 'response.audio.delta', 'input_audio_buffer.append', 'session.output_audio.delta', 'session.input_audio.append'])

// Per-chunk firehose: one event per ~100ms mic frame / audio chunk / token.
// Hidden unless the Deltas toggle is on — each one is a store write, and the
// resulting console repaints were starving audio playout on slower machines.
const CHATTY = new Set([
  ...AGGREGATE,
  'response.output_audio_transcript.delta',
  'response.audio_transcript.delta',
  'conversation.item.input_audio_transcription.delta',
])

const VERBOSE_KEY = 'rvp-verbose-events'

interface State {
  wsStatus: WsStatus
  speech: boolean
  gated: boolean
  micOn: boolean
  micLevel: number
  latencyMs: number | null
  audioState: string
  events: ConsoleEvent[]
  paused: boolean
  verbose: boolean
  turns: Turn[]

  setWsStatus(s: WsStatus): void
  setSpeech(on: boolean): void
  setGated(on: boolean): void
  setMicOn(on: boolean): void
  setMicLevel(l: number): void
  setLatency(ms: number): void
  setAudioState(s: string): void
  setPaused(p: boolean): void
  setVerbose(v: boolean): void
  logEvent(dir: Dir, type: string, payload: unknown): void
  clearEvents(): void
  clearTurns(): void

  upsertTurn(key: string, role: Turn['role'], mutate: (t: Turn) => void): void
  appendTurnText(key: string, role: Turn['role'], delta: string): void
  upsertChip(turnKey: string, itemId: string, mutate: (c: ToolChip) => void, name?: string): void
}

let nextId = 1

export const useStore = create<State>((set, get) => ({
  wsStatus: 'disconnected',
  speech: false,
  gated: false,
  micOn: false,
  micLevel: 0,
  latencyMs: null,
  audioState: 'no audio ctx',
  events: [],
  paused: false,
  verbose: typeof localStorage !== 'undefined' && localStorage.getItem(VERBOSE_KEY) === '1',
  turns: [],

  setWsStatus: (wsStatus) => set({ wsStatus }),
  setSpeech: (speech) => set({ speech }),
  setGated: (gated) => set({ gated }),
  setMicOn: (micOn) => set({ micOn }),
  setMicLevel: (micLevel) => set({ micLevel }),
  setLatency: (latencyMs) => set({ latencyMs }),
  setAudioState: (audioState) => set({ audioState }),
  setPaused: (paused) => set({ paused }),
  setVerbose: (verbose) => {
    try {
      localStorage.setItem(VERBOSE_KEY, verbose ? '1' : '0')
    } catch {
      // private mode etc. — the toggle still works for this session
    }
    set({ verbose })
  },

  logEvent: (dir, type, payload) => {
    const { events, verbose } = get()
    if (!verbose && CHATTY.has(type)) return
    const last = events[events.length - 1]
    if (AGGREGATE.has(type) && last && last.type === type && last.dir === dir) {
      const updated = { ...last, count: last.count + 1, ts: Date.now() }
      set({ events: [...events.slice(0, -1), updated] })
      return
    }
    const next = [...events, { id: nextId++, ts: Date.now(), dir, type, payload, count: 1 }]
    if (next.length > MAX_EVENTS) next.splice(0, next.length - MAX_EVENTS)
    set({ events: next })
  },
  clearEvents: () => set({ events: [] }),
  clearTurns: () => set({ turns: [] }),

  upsertTurn: (key, role, mutate) => {
    const turns = [...get().turns]
    let idx = turns.findIndex((t) => t.key === key)
    if (idx < 0) {
      turns.push({ key, role, text: '', pending: false, chips: [] })
      idx = turns.length - 1
    }
    const copy = { ...turns[idx], chips: [...turns[idx].chips] }
    mutate(copy)
    turns[idx] = copy
    set({ turns })
  },

  appendTurnText: (key, role, delta) => {
    get().upsertTurn(key, role, (t) => {
      t.text += delta
      t.pending = false
    })
  },

  upsertChip: (turnKey, itemId, mutate, name) => {
    get().upsertTurn(turnKey, 'assistant', (t) => {
      let idx = t.chips.findIndex((c) => c.itemId === itemId)
      if (idx < 0) {
        t.chips.push({ itemId, name: name ?? 'tool', status: 'in_progress', args: '' })
        idx = t.chips.length - 1
      }
      const chip = { ...t.chips[idx] }
      mutate(chip)
      t.chips[idx] = chip
    })
  },
}))

export function eventsToJsonl(events: ConsoleEvent[]): string {
  return (
    events
      .map((e) =>
        JSON.stringify({
          ts: new Date(e.ts).toISOString(),
          dir: e.dir,
          type: e.type,
          ...(e.count > 1 ? { aggregated: e.count } : {}),
          event: e.payload,
        }),
      )
      .join('\n') + '\n'
  )
}
