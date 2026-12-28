# Round 4: item 15 (GPU capability detection, WebGPU)

Change: src/render/gpu-capabilities.ts. WebGPU now reports the adapter's vendor, architecture,
description and isFallbackAdapter, and sets `software` when the adapter is a fallback or software
renderer. Before, WebGPU reported only features and texture size, so a software WebGPU adapter was
not identified.

Test: test/gpu-webgpu-detect.test.js (4 tests, fake navigator.gpu, no browser needed). Existing
gpu-quality and render tests still pass (18/18 across the three files).

Not verified: real WebGPU adapters on hardware (item 15 needs a Chromium with WebGPU on your laptop).
Item 16 (classification against physical hardware) also needs the laptop.
