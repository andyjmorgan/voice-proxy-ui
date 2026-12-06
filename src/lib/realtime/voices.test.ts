import { describe, expect, it } from 'vitest'
import { providersForModel, resolveVoice, voiceCatalogURL, wireVoice, type VoiceProvider } from './voices'
const catalog: VoiceProvider[] = [
 {id:'pocket', default:'alba', voices:['alba','marius'], streaming:true},
 {id:'kokoro', default:'af_heart', voices:['af_heart'], streaming:true},
 {id:'openai', default:'coral', voices:['coral','fable'], streaming:true},
 {id:'supertonic', default:'F1', voices:['F1','M1'], streaming:true},
]
describe('provider and voice selection', () => {
 it('defaults to Pocket and migrates bare stored presets', () => {
  expect(resolveVoice('gemma-4-26b', null, catalog)).toBe('pocket/alba')
  expect(resolveVoice('gemma-4-26b', 'af_heart', catalog)).toBe('kokoro/af_heart')
 })
 it('resets incompatible voices when changing conversation models', () => {
  expect(resolveVoice('gemma-4-26b', 'vibe/en-Emma_woman', catalog)).toBe('pocket/alba')
  expect(resolveVoice('gpt-realtime-mini', 'pocket/marius', catalog)).toBe('openai/marin')
  expect(resolveVoice('gpt-realtime-mini', 'openai/fable', catalog)).toBe('openai/marin')
  expect(resolveVoice('gemma-4-26b', 'pocket/marius', catalog)).toBe('pocket/marius')
  expect(resolveVoice('gemma-4-26b', 'supertonic/M1', catalog)).toBe('supertonic/M1')
  expect(providersForModel('gemma-4-26b', catalog).map(p=>p.id)).toEqual(['kokoro','openai','pocket','supertonic'])
 })
 it('limits native speech models to their supported provider and voices', () => {
  expect(providersForModel('voicechat-11b', catalog)).toEqual([])
  expect(providersForModel('gpt-realtime-mini', catalog).map(p=>p.id)).toEqual(['openai'])
  expect(providersForModel('gpt-realtime-mini', catalog)[0].voices).not.toContain('fable')
 })
 it('uses bare OpenAI voices and qualified pipeline voices on the wire', () => {
  expect(wireVoice('gpt-realtime-mini', 'openai/coral')).toBe('coral')
  expect(wireVoice('gpt-realtime-mini', 'kokoro/af_heart')).toBe('marin')
  expect(wireVoice('gemma-4-26b', 'pocket/alba')).toBe('pocket/alba')
  expect(wireVoice('voicechat-11b', 'pocket/alba')).toBe('')
 })
 it('fetches metadata without carrying websocket routing queries', () => {
  expect(voiceCatalogURL('wss://realtime.donkeywork.dev/v1/realtime?model=test')).toBe('https://realtime.donkeywork.dev/v1/audio/voices')
 })
})
