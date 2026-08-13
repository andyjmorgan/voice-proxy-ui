/**
 * Microphone capture: AudioWorklet tap (ScriptProcessor fallback) →
 * ~100ms blocks resampled to 24 kHz PCM16.
 *
 * Behaviour carried over from the flat tester:
 *  - echoCancellation/noiseSuppression/autoGainControl on
 *  - deviceId as "ideal" so a vanished device falls back to default
 *  - the worklet keeps running while half-duplex gating drops frames, so
 *    the level meter stays live and restart is instant
 */

import { WIRE_RATE, floatToPcm16, resampleLinear, rms } from './pcm'

const WORKLET_SRC = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('rvp-tap', Tap);`

export interface CaptureCallbacks {
  /** ~100ms of PCM16 at 24k, ready for input_audio_buffer.append. */
  onBlock: (pcm: Uint8Array) => void
  /** Mic level 0..1 per worklet chunk (meter). */
  onLevel: (level: number) => void
}

export class CaptureEngine {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private queue: Float32Array[] = []
  private queued = 0
  private cb: CaptureCallbacks

  constructor(cb: CaptureCallbacks) {
    this.cb = cb
  }

  get running(): boolean {
    return this.ctx !== null
  }

  async start(deviceId: string): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
      },
    })
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.ctx = new Ctx()
    await this.ctx.resume()
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.queue = []
    this.queued = 0

    if (this.ctx.audioWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }))
      await this.ctx.audioWorklet.addModule(url)
      URL.revokeObjectURL(url)
      const node = new AudioWorkletNode(this.ctx, 'rvp-tap')
      node.port.onmessage = (e) => this.onChunk(e.data as Float32Array)
      this.source.connect(node)
      // worklet needs no output; keep the graph alive via a muted gain
      const g = this.ctx.createGain()
      g.gain.value = 0
      node.connect(g).connect(this.ctx.destination)
      this.node = node
    } else {
      const node = this.ctx.createScriptProcessor(4096, 1, 1)
      node.onaudioprocess = (e) => this.onChunk(e.inputBuffer.getChannelData(0).slice(0))
      this.source.connect(node)
      const g = this.ctx.createGain()
      g.gain.value = 0
      node.connect(g).connect(this.ctx.destination)
      this.node = node
    }
  }

  stop(): void {
    if (this.node) {
      try {
        this.node.disconnect()
      } catch {
        /* already gone */
      }
      this.node = null
    }
    if (this.source) {
      try {
        this.source.disconnect()
      } catch {
        /* already gone */
      }
      this.source = null
    }
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.ctx?.close()
    this.ctx = null
  }

  private onChunk(chunk: Float32Array): void {
    if (!this.ctx) return
    this.cb.onLevel(rms(chunk))
    this.queue.push(chunk)
    this.queued += chunk.length
    const inRate = this.ctx.sampleRate
    const need = Math.ceil((2400 * inRate) / WIRE_RATE) // ~100ms at mic rate
    while (this.queued >= need) {
      const block = new Float32Array(need)
      let filled = 0
      while (filled < need) {
        const head = this.queue[0]
        const take = Math.min(head.length, need - filled)
        block.set(head.subarray(0, take), filled)
        filled += take
        if (take === head.length) this.queue.shift()
        else this.queue[0] = head.subarray(take)
      }
      this.queued -= need
      this.cb.onBlock(floatToPcm16(resampleLinear(block, inRate, WIRE_RATE)))
    }
  }
}
