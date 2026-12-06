import { describe, expect, it } from 'vitest'
import { DEFAULT_MODEL, MODELS, isLocalModel, modelProtocol, modelUsesTurnPicker, modelUsesVoicePicker, resolveRealtimeModel, resolveTurnDetection, wireModel } from './models'

describe('realtime models', () => {
  it('keeps the default in the registry', () => {
    expect(MODELS.some((model) => model.id === DEFAULT_MODEL)).toBe(true)
    expect(MODELS.some((model) => model.id === 'gemma-4-e4b')).toBe(false)
  })

  it('disables voice updates for VoiceChat', () => {
    expect(modelUsesVoicePicker('voicechat-11b')).toBe(false)
    expect(modelUsesVoicePicker('gemma-4-26b')).toBe(true)
  })

  it('offers turn detection only on the pipeline model', () => {
    expect(modelUsesTurnPicker('gemma-4-26b')).toBe(true)
    expect(modelUsesTurnPicker('gpt-realtime-mini')).toBe(false)
    expect(modelUsesTurnPicker('voicechat-11b')).toBe(false)
  })

  it('defaults turn detection to VAD', () => {
    expect(resolveTurnDetection(null)).toBe('server_vad')
    expect(resolveTurnDetection('bogus')).toBe('server_vad')
    expect(resolveTurnDetection('tyger')).toBe('tyger')
  })

  it('falls back when a removed model is still persisted', () => {
    expect(resolveRealtimeModel('gemma-4-e4b')).toBe(DEFAULT_MODEL)
  })

  it('runs Live models over the Live protocol with their wire model', () => {
    expect(modelProtocol('gemma-4-26b')).toBe('realtime')
    expect(modelProtocol('gemma-4-26b-live')).toBe('live')
    expect(modelProtocol('gpt-live-1')).toBe('live')
    expect(wireModel('gemma-4-26b-live')).toBe('gemma-4-26b')
    expect(wireModel('gpt-live-1')).toBe('gpt-live-1')
    expect(isLocalModel('gemma-4-26b-live')).toBe(true)
    expect(isLocalModel('gpt-live-1')).toBe(false)
  })
})
