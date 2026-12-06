/** realtime: OpenAI Realtime GA events at /v1/realtime. live: the GPT-Live
 * protocol at /v1/live/sessions (full duplex, no turns on the wire). */
export type Protocol = 'realtime' | 'live'

export type RealtimeModel = {
  id: string
  label: string
  voicePicker: boolean
  /** Pipeline backend: the client picks turn detection (Silero VAD or TYGER). */
  turnPicker: boolean
  protocol: Protocol
  /** Model name on the wire when the picker id differs (the same LLM over Live). */
  wire?: string
}

export const MODELS: readonly RealtimeModel[] = [
  { id: 'gemma-4-26b', label: 'Gemma 4 26B', voicePicker: true, turnPicker: true, protocol: 'realtime' },
  { id: 'gemma-4-26b-live', label: 'Gemma 4 26B · Live (TYGER)', voicePicker: true, turnPicker: false, protocol: 'live', wire: 'gemma-4-26b' },
  { id: 'gpt-live-1', label: 'GPT-Live 1', voicePicker: false, turnPicker: false, protocol: 'live' },
  { id: 'gpt-realtime-mini', label: 'GPT Realtime Mini', voicePicker: true, turnPicker: false, protocol: 'realtime' },
  { id: 'voicechat-11b', label: 'VoiceChat 11B', voicePicker: false, turnPicker: false, protocol: 'realtime' },
]

export const DEFAULT_MODEL = 'gemma-4-26b'

export function resolveRealtimeModel(id: string | null | undefined): string {
  return id && MODELS.some((model) => model.id === id) ? id : DEFAULT_MODEL
}

export type TurnDetection = 'server_vad' | 'tyger'

export const TURN_DETECTIONS: readonly { id: TurnDetection; label: string }[] = [
  { id: 'server_vad', label: 'Silero VAD' },
  { id: 'tyger', label: 'TYGER' },
]

export function modelUsesTurnPicker(id: string): boolean {
  return MODELS.find((model) => model.id === id)?.turnPicker ?? false
}

export function resolveTurnDetection(id: string | null | undefined): TurnDetection {
  return id === 'tyger' ? 'tyger' : 'server_vad'
}

export function modelUsesVoicePicker(id: string): boolean {
  return MODELS.find((model) => model.id === id)?.voicePicker ?? true
}

export function modelProtocol(id: string): Protocol {
  return MODELS.find((model) => model.id === id)?.protocol ?? 'realtime'
}

export function wireModel(id: string): string {
  return MODELS.find((model) => model.id === id)?.wire ?? id
}

/** The gateway's own stack: usable without a key on local voices. */
export function isLocalModel(id: string): boolean {
  return wireModel(id).startsWith('gemma-4')
}
