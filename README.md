# voice-proxy-ui

Browser tester for the Realtime Voice Gateway — live at **https://test-voiceproxy.donkeywork.dev**.

One self-contained page (`web/index.html`, vanilla JS + CSS, DonkeyWork tokens, light/dark): talk to the gateway with the mic, hear replies, and watch the raw server event stream + transcripts live. Built for protocol debugging.

## Connecting

- Gateway: `wss://realtime.donkeywork.dev/v1/realtime` (`?model=gemma-4-26b` / `gemma-4-e4b` route to the pipeline backend; default is the OpenAI passthrough).
- Auth: browsers can't set WS headers, so the page uses the OpenAI subprotocol convention — `["realtime", "openai-insecure-api-key.<key>"]`. Key lives in the DonkeyWork Vault as `realtime-proxy` (`dwvault credentials get realtime-proxy`). **Never bake the key into this page** — it's user-entered, localStorage only.

## Hard-won audio notes (all bit us live on iPhone)

- Don't construct the playback `AudioContext` with `{sampleRate: 24000}` — silent output on iOS. Default rate + manual resample.
- Browser AEC does **not** cancel `AudioContext.destination` output — the mic hears the TTS and the assistant barges itself in. Playback must route through `createMediaStreamDestination()` → hidden `<audio autoplay playsinline>`; media-element output *is* in the AEC reference. This also enables `HTMLMediaElement.setSinkId` speaker pick and iOS media-volume routing.
- All audio unlocks (`ctx.resume()` + `el.play()`) must happen inside user gestures; the 🔊/🔇 header indicator and "tap to enable audio" banner make suspension visible.
- PCM16 chunks must stay sample-aligned (odd-byte carry) or playback is static.
- …and the carry must be **reset between responses** (flush, `response.output_audio.done`, `response.done`): a response whose final delta has odd length leaves a stale byte that byte-shifts the *entire next response* into static ("random noise after it finishes speaking"). Clamp the playback schedule cursor (`playNextAt`) back to `ctx.currentTime` once the queue drains, too.
- Even with media-element routing, **iOS Safari's AEC still leaks TTS into the mic** — the assistant hears itself and loops (echo → `speech_started` → barge-in → transcribed echo → response → …). The reachy robot on the same gateway is clean because it has a real AEC/capture stack; page audio on iOS cannot be trusted. The fix is **half-duplex gating**, not more AEC: with the "Barge-in" toggle OFF, mic frames are dropped client-side while assistant audio is playing (+300ms hangover; worklet keeps running so the meter stays live). Default is OFF (gated) on iOS, ON on desktop, persisted per browser.

## Deploying

Serving is GitOps'd in the lab repo (`DonkeyWork-Lab`), manifests at `clusters/attic/applications/voiceproxy-tester/` (attic cluster, ns `voiceproxy-tester`, cloudflared hostname `test-voiceproxy.donkeywork.dev`).

From this repo:

```sh
docker build -t 192.168.0.140:5555/voiceproxy-tester/web:latest .
docker push 192.168.0.140:5555/voiceproxy-tester/web:latest
kubectl --context=attic -n voiceproxy-tester rollout restart deploy/voiceproxy-tester
```

Design note: Obsidian → `Personal/Projects/Realtime Voice Gateway/Notes/Design - Browser Tester (test-voiceproxy)`.
