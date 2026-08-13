# voice-proxy-ui

Browser tester for the Realtime Voice Gateway — live at
**https://test-voiceproxy.donkeywork.dev**.

A React + TypeScript + Vite + Tailwind app on the DonkeyWork design system
(semantic tokens, Radix primitives, light/dark): talk to the gateway with the
mic, hear replies, switch voices live, and watch the raw server event stream +
transcripts side by side. Built for protocol debugging. The original flat-file
tester is preserved at `legacy-web/` for reference.

## Connecting

- Gateway: `wss://realtime.donkeywork.dev/v1/realtime` (`?model=gemma-4-26b` /
  `gemma-4-e4b` route to the pipeline backend; `gpt-realtime-mini` is the
  OpenAI passthrough).
- Auth: browsers can't set WS headers, so the page uses the OpenAI subprotocol
  convention — `["realtime", "openai-insecure-api-key.<key>"]`. Key lives in
  the DonkeyWork Vault as `realtime-proxy`. **Never bake the key into this
  page** — it's user-entered, localStorage only.
- Voice picker: sends `session.update audio.output.voice` with
  `provider/preset` names resolved by the gateway's TTS registry (vibe
  presets, kokoro). Applies on connect and live mid-session; "Default voice"
  leaves the gateway's engine untouched.

## Architecture

```
src/
├── lib/audio/
│   ├── pcm.ts        # resample, PCM16<->float, base64, RMS
│   ├── playback.ts   # PlaybackEngine: scheduling, jitter prebuffer, carry,
│   │                 #   barge-in flush, half-duplex gate (unit-tested on a
│   │                 #   fake clock — the whole point of the rewrite)
│   └── capture.ts    # AudioWorklet mic tap -> ~100ms 24k PCM16 blocks
├── lib/realtime/session.ts  # WS + server-event folding + audio wiring
├── store.ts          # zustand: events console (×N aggregation), turns, chips
└── components/       # ConnectivityCard, ControlsBar, Conversation, Events
```

State lives in the store; the session controller owns the WebSocket and both
audio engines; components only dispatch intent and render. `npm test` runs
the vitest suite (playback scheduling, aggregation, store folding).

## Hard-won audio notes (each of these bit us live)

- **Chromium's MediaStream→`<audio>` playout time-stretches stream starts.**
  Routing playback through `createMediaStreamDestination()` → media element
  (the AEC-reference path) makes the first moments of every response sound
  slow and drawn out, catching up as its buffer fills — proven by replaying
  identical bytes through both paths. Hence the **Direct output** toggle:
  `ctx.destination` (clean, default on desktop) vs element routing (AEC-safe,
  default on iOS where echo cancellation genuinely needs the reference).
  Direct output + Barge-in ON on open speakers can let the assistant hear
  itself — half-duplex gating (Barge-in OFF) or headphones covers it.
- **Never resample speech in JS or via AudioBufferSourceNode rate conversion**
  — both linear-interpolate and alias audibly ("tinny"). On desktop the
  AudioContext is created at 24000 Hz so speech is never buffer-resampled;
  the browser's output stage does the one device-rate conversion properly.
  On iOS a 24k context renders silence, so iOS keeps the default rate.
- **Jitter prebuffer**: the first ~200ms of a response is held and played as
  one gapless region (`PREBUFFER_S`, max-wait flush) — early chunks arriving
  at realtime pace otherwise each get scheduled behind a 40ms floor,
  inserting micro-gaps.
- Browser AEC does **not** cancel `AudioContext.destination` output — that's
  why element routing exists at all, and why disabling it trades echo safety
  for fidelity.
- All audio unlocks (`ctx.resume()` + `el.play()`) must happen inside user
  gestures; the header indicator and "tap to enable audio" banner make
  suspension visible, and any pointer gesture revives a suspended context.
- PCM16 chunks must stay sample-aligned (odd-byte carry), and the carry must
  reset between responses — a stale byte byte-shifts the entire next response
  into static. The schedule cursor clamps back to `ctx.currentTime` when the
  queue drains so a new response never schedules against a stale timeline.
- Even with media-element routing, **iOS Safari's AEC still leaks TTS into
  the mic** (echo → `speech_started` → barge-in loop). The fix is
  **half-duplex gating**, not more AEC: with Barge-in OFF, mic frames are
  dropped client-side while assistant audio plays (+300ms hangover; the
  worklet keeps running so the meter stays live). Default OFF on iOS, ON on
  desktop, persisted per browser.

## Developing

```sh
npm install
npm run dev      # vite dev server
npm test         # vitest (audio engine + store)
npm run build    # tsc + production bundle
```

## Deploying

Serving is GitOps'd in the lab repo (`DonkeyWork-Lab`), manifests at
`clusters/attic/applications/voiceproxy-tester/` (attic cluster, ns
`voiceproxy-tester`, cloudflared hostname `test-voiceproxy.donkeywork.dev`).
The nginx config serves `index.html` with `no-cache` (Cloudflare's edge once
pinned users to stale bundles) and hashed assets as immutable.

From this repo:

```sh
docker build -t 192.168.0.140:5555/voiceproxy-tester/web:latest .
docker push 192.168.0.140:5555/voiceproxy-tester/web:latest
kubectl --context=attic -n voiceproxy-tester rollout restart deploy/voiceproxy-tester
```

Design note: Obsidian → `Personal/Projects/Realtime Voice Gateway/Notes/Design - Browser Tester (test-voiceproxy)`.
