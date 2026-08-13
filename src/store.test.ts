/** Store logic: console aggregation and turn/chip folding. */
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_EVENTS, eventsToJsonl, useStore } from './store'

beforeEach(() => {
  useStore.setState({ events: [], turns: [], verbose: true })
})

describe('event console', () => {
  it('drops per-chunk events entirely when verbose is off (the default)', () => {
    useStore.setState({ verbose: false })
    const s = useStore.getState()
    s.logEvent('out', 'input_audio_buffer.append', {})
    s.logEvent('in', 'response.output_audio.delta', {})
    s.logEvent('in', 'response.output_audio_transcript.delta', {})
    s.logEvent('in', 'conversation.item.input_audio_transcription.delta', {})
    s.logEvent('in', 'response.done', {})
    const events = useStore.getState().events
    expect(events).toHaveLength(1)
    expect(events[0].type).toBe('response.done')
  })

  it('aggregates consecutive audio deltas ×N onto the latest row', () => {
    const s = useStore.getState()
    s.logEvent('in', 'response.output_audio.delta', {})
    s.logEvent('in', 'response.output_audio.delta', {})
    s.logEvent('in', 'response.output_audio.delta', {})
    s.logEvent('in', 'response.done', {})
    const events = useStore.getState().events
    expect(events).toHaveLength(2)
    expect(events[0].count).toBe(3)
    expect(events[1].type).toBe('response.done')
  })

  it('does not aggregate across direction or interleaved types', () => {
    const s = useStore.getState()
    s.logEvent('out', 'input_audio_buffer.append', {})
    s.logEvent('in', 'response.output_audio.delta', {})
    s.logEvent('out', 'input_audio_buffer.append', {})
    expect(useStore.getState().events).toHaveLength(3)
  })

  it('bounds the buffer at MAX_EVENTS with drop-oldest', () => {
    const s = useStore.getState()
    for (let i = 0; i < MAX_EVENTS + 10; i++) s.logEvent('in', 'session.created', { i })
    const events = useStore.getState().events
    expect(events).toHaveLength(MAX_EVENTS)
    expect((events[0].payload as { i: number }).i).toBe(10)
  })

  it('exports jsonl with aggregation counts', () => {
    const s = useStore.getState()
    s.logEvent('in', 'response.output_audio.delta', {})
    s.logEvent('in', 'response.output_audio.delta', {})
    const line = eventsToJsonl(useStore.getState().events).trim()
    expect(JSON.parse(line).aggregated).toBe(2)
  })
})

describe('turns and chips', () => {
  it('streams assistant text into one turn', () => {
    const s = useStore.getState()
    s.appendTurnText('r_1', 'assistant', 'Hel')
    s.appendTurnText('r_1', 'assistant', 'lo')
    const turns = useStore.getState().turns
    expect(turns).toHaveLength(1)
    expect(turns[0].text).toBe('Hello')
  })

  it('chips fold status and args by item id', () => {
    const s = useStore.getState()
    s.upsertChip('r_1', 'item_1', () => undefined, 'brave_web_search')
    s.upsertChip('r_1', 'item_1', (c) => {
      c.args += '{"q":'
    })
    s.upsertChip('r_1', 'item_1', (c) => {
      c.status = 'completed'
    })
    const turn = useStore.getState().turns[0]
    expect(turn.chips).toHaveLength(1)
    expect(turn.chips[0].name).toBe('brave_web_search')
    expect(turn.chips[0].status).toBe('completed')
  })
})
