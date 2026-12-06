import { describe, expect, it } from 'vitest'
import { liveURL, realtimeURL } from './session'

describe('endpoint URLs', () => {
  it('derives both endpoints from the gateway', () => {
    expect(realtimeURL('wss://realtime.donkeywork.dev', 'gemma-4-26b')).toBe('wss://realtime.donkeywork.dev/v1/realtime?model=gemma-4-26b')
    expect(liveURL('wss://realtime.donkeywork.dev/')).toBe('wss://realtime.donkeywork.dev/v1/live/sessions')
  })
  it('accepts a stored endpoint URL from before', () => {
    expect(liveURL('ws://localhost:8085/v1/realtime?model=x')).toBe('ws://localhost:8085/v1/live/sessions')
    expect(realtimeURL('wss://h/v1/realtime', 'gpt-realtime-mini')).toBe('wss://h/v1/realtime?model=gpt-realtime-mini')
  })
})
