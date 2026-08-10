/**
 * PCM helpers shared by capture and playback.
 * The gateway speaks 24 kHz mono PCM16, base64-encoded on the wire.
 */

export const WIRE_RATE = 24000

/** Linear resample between arbitrary rates. */
export function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const outN = Math.max(1, Math.floor(input.length / ratio))
  const out = new Float32Array(outN)
  const last = input.length - 1
  for (let i = 0; i < outN; i++) {
    const pos = i * ratio
    const i0 = Math.min(Math.floor(pos), last)
    const frac = pos - i0
    out[i] = input[i0] * (1 - frac) + input[Math.min(i0 + 1, last)] * frac
  }
  return out
}

/** Float32 [-1,1] → PCM16 bytes. */
export function floatToPcm16(input: Float32Array): Uint8Array {
  const i16 = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    i16[i] = Math.max(-32768, Math.min(32767, Math.round(input[i] * 32767)))
  }
  return new Uint8Array(i16.buffer)
}

/** PCM16 bytes (even length) → Float32 [-1,1]. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const n = bytes.byteLength >> 1
  const i16 = new Int16Array(bytes.buffer, bytes.byteOffset, n)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = i16[i] / 32768
  return out
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const CH = 0x8000
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CH)))
  }
  return btoa(bin)
}

export function base64ToBytes(b64: string): Uint8Array {
  const raw = atob(b64)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/** RMS level of a chunk (for the mic meter). */
export function rms(input: Float32Array): number {
  let sum = 0
  for (let i = 0; i < input.length; i++) sum += input[i] * input[i]
  return Math.sqrt(sum / (input.length || 1))
}
