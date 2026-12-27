# WINTER P0 items — v11 verification

## Environment
- Clean `npm ci` (406 packages). `npm run build:winter` exit 0.

## Results
- Node suite: 390 tests, 390 pass, 0 fail.
- Browser suite (Chromium, software WebGL): 31 tests, 31 pass, 0 fail (includes the 6 new audio tests).

## P0 1 — Audio runtime hardening: DONE
- src/game/runtime/audio.ts rewritten, same public API plus playAt, setListener, activeVoices.
- Validation: non-empty ids, ArrayBuffer data, non-empty data, decode errors reported with the asset id, finite volume/rate/position/listener values, rate in (0, 16], boolean loop.
- Spatial: playAt uses a PannerNode (HRTF, inverse distance, optional maxDistance).
- Disposal: dispose stops and releases voices, closes an owned context, is idempotent, and every later call throws "AudioEngine is disposed".
- Tests (test/audio-engine.browser.test.mjs, real OfflineAudioContext rendering in Chromium): decoded WAV peak ~0.5; linear volume; spatial near/far ratio > 4 at 10x distance; voice release after end; all validation messages; disposal.
- desktop/ui/engine/game/runtime/audio.js updated to the new module (the desktop UI loads its own copy and the build script does not refresh it).

## P0 2 — Bounded physics event queue: DONE
- src/physics/world3d.ts: createEventQueue(max) with overflow policy. Ordinary events are dropped when full. Critical events (characterLanded, characterLeftGround) are always kept: they evict the oldest ordinary event, or the oldest event if none is ordinary.
- Option maxEvents (default 1024, integer >= 1). World method eventStats() returns { queued, dropped, droppedCritical }. destroy() clears the queue.
- Tests (test/event-queue.test.js, 10 tests): capacity; overflow order; critical kept over contacts; critical-only overflow counted; drain and clear counters; validation; real physics burst with cap 4 stays bounded; real character landing delivered while the queue is saturated.

## Still open (not in this package)
- P0 3 Complete game export: not started.
- P0 4 AI-to-engine integration: not started.
- Phase 4 0.931 m displacement: definition unknown. Rust cargo check passes on Rust 1.92 (compile only).
- Phase 5 and all P1/P2 items: not started.
