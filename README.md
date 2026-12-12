# voice-proxy-ui

Chatter, the andrewmorgan.ai browser tester for the Realtime Voice Gateway — live at
**https://chatter.andrewmorgan.ai**.

A React + TypeScript + Vite + Tailwind app on the andrewmorgan.ai design system
(Sage accent, IBM Plex, the am.ai mark, Radix primitives, light/dark, dark by default): talk to the gateway with the
mic, hear replies, switch voices live, and watch the raw server event stream +
transcripts side by side. Built for protocol debugging. The original flat-file
tester is preserved at `legacy-web/` for reference.

## Connecting

- Gateway: `wss://realtime.andrewmorgan.ai/v1/realtime`
  (`?model=gemma-4-26b` routes to the pipeline backend;
  `gpt-realtime-mini` is the OpenAI passthrough).
- Auth: browsers can't set WS headers, so the page uses the OpenAI subprotocol
  convention — `["realtime", "openai-insecure-api-key.<key>"]`. Key lives in
  the Bifrost keyring as `realtime-proxy`. **Never bake the key into this
  page** — it's user-entered, localStorage only.
- Provider and voice pickers read `GET /v1/audio/voices` from the gateway.
  Gemma pipeline sessions offer Vibe, Kokoro, OpenAI speech and Pocket. The
  voice list contains only that provider's supported presets. Fresh browser
  settings default to Pocket/Jane; compatible saved choices are preserved.
- Pipeline selections use `audio.output.voice: "provider/preset"` and apply
  to the next generation. Pocket streams 24 kHz PCM from office CPUs and
  offers 26 preset voices with the English model. Vibe runs on the Spark.
- GPT Realtime Mini offers only its ten native OpenAI voices. The client
  sends bare voice names and requires disconnecting before changing voice.
  VoiceChat has no provider or voice selector.
- The conversation model and connection settings are locked while connected.
  Changing the conversation model resets incompatible voice choices.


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

Serving is GitOps'd in the lab repo, manifests at
`clusters/office/applications/voiceproxy-tester/` (office cluster, ns
`voiceproxy-tester`, cloudflared hostname `chatter.andrewmorgan.ai`).
The nginx config serves `index.html` with `no-cache` (Cloudflare's edge once
pinned users to stale bundles) and hashed assets as immutable.

From this repo:

```sh
TAG=live-$(date +%Y%m%d)a
docker build -t 192.168.0.140:5555/voiceproxy-tester/web:$TAG .
docker push 192.168.0.140:5555/voiceproxy-tester/web:$TAG
# pin $TAG in clusters/office/applications/voiceproxy-tester/deployment.yaml, then:
kubectl --context=office apply -f /mnt/lab/k3s/clusters/office/applications/voiceproxy-tester/deployment.yaml
kubectl --context=office -n voiceproxy-tester rollout status deploy/voiceproxy-tester
```

Design note: Obsidian → `Personal/Projects/Realtime Voice Gateway/Notes/Design - Browser Tester (test-voiceproxy)`.


## Reference voices

Pocket's voice list comes from the running service. “Refresh voices” picks up
voices added in another browser. “Add reference voice” uploads a named WAV
using the gateway API key and selects the returned voice automatically.
The control is available only when the service advertises full-model support.
Use a 1–30 second, 16-bit PCM WAV, mono or stereo, at 8–48 kHz (maximum 6 MiB).
Reference embeddings are shared across all three office replicas.

The full Pocket model is deployed. Reference uploads are enabled; the shared
`custom-alba-reference` voice is a tested example made from generated audio.
