export type VoiceProvider = { id: string; default: string; voices: string[]; streaming: boolean; reference_voices?: boolean; error?: string }
export const REALTIME_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar']
export const PROVIDER_LABELS: Record<string, string> = { vibe: 'Vibe', kokoro: 'Kokoro', openai: 'OpenAI', pocket: 'Pocket', supertonic: 'Supertonic' }

export function providersForModel(model: string, catalog: VoiceProvider[]): VoiceProvider[] {
  if (model === 'voicechat-11b') return []
  if (model.startsWith('gpt-realtime')) return [{ id: 'openai', default: 'marin', voices: REALTIME_VOICES, streaming: true }]
  return ['vibe', 'kokoro', 'openai', 'pocket', 'supertonic'].flatMap(id => catalog.filter(p => p.id === id))
}

export function resolveVoice(model: string, stored: string | null, catalog: VoiceProvider[]): string {
  const providers = providersForModel(model, catalog)
  if (!providers.length) return ''
  const [providerID, preset] = stored?.includes('/')
    ? stored.split('/', 2)
    : [providers.find(p => p.voices.includes(stored ?? ''))?.id, stored]
  const provider = providers.find(p => p.id === providerID) ?? providers.find(p => p.id === 'pocket') ?? providers[0]
  const voice = provider.voices.includes(preset ?? '') ? preset! : provider.default
  return `${provider.id}/${voice}`
}

export function wireVoice(model: string, stored: string): string {
  if (model === 'voicechat-11b') return ''
  if (model.startsWith('gpt-realtime')) {
    const voice = stored.startsWith('openai/') ? stored.slice(7) : stored
    return REALTIME_VOICES.includes(voice) ? voice : 'marin'
  }
  return stored
}

export function voiceCatalogURL(gateway: string): string {
  const url = new URL(gateway)
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
  url.pathname = '/v1/audio/voices'
  url.search = ''
  url.hash = ''
  return url.toString()
}
