/** Minimal WAV container for PCM16 mono — diagnostic replay/download path. */
import { WIRE_RATE } from './pcm'

export function pcm16ToWav(pcm: Uint8Array, sampleRate = WIRE_RATE): Blob {
  const header = new ArrayBuffer(44)
  const v = new DataView(header)
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  writeStr(36, 'data')
  v.setUint32(40, pcm.length, true)
  return new Blob([header, pcm.slice().buffer as ArrayBuffer], { type: 'audio/wav' })
}
