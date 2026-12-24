# Library integration matrix (Phase 0 decisions — no code integrated yet)

| Library | Version | License | Decision | Reason |
|---|---|---|---|---|
| postprocessing | 6.39.6 | Zlib (verified) | Adapt algorithms → native WebGL2 passes | Depends on Three.js; port bloom/tone-map shaders |
| three-mesh-bvh | 0.10.1 | MIT | Adapt BVH build/traversal to WINTER mesh data | Engine has no BVH; algorithm is renderer-independent |
| three-gpu-pathtracer | 0.0.31 | MIT | Optional editor/offline only, later | Three.js-bound; not a runtime dependency |
| detect-gpu | 6.0.36 | MIT (verified) | Build native capability detection; benchmark data optional | Quality presets are a Phase 2 item |
| FastNoiseLite | 1.1.1 | MIT | Integrate (native TS port of noise functions) | Renderer-independent; deterministic terrain |
| poisson-disk-sampling | 2.3.1 | MIT | Integrate | Renderer-independent; vegetation/prop placement |
| WeedsJS | 0.24.1 | MIT (verified) | Evaluate; likely reject | Three.js/WebGPU; overlaps godot-grass |
| SeedOcean | 0.6.0-alpha | MIT (verified) | Reject for production path | WebGPU-only; WINTER ocean already WebGL2 |
| 3DTilesRendererJS | 0.5.5 | Apache-2.0 (verified) | Evaluate spatial index only; later | Large-world streaming is a Phase 3+ item |
| yuka | 0.7.8 | MIT (verified) | Adapt steering/behaviour algorithms | Renderer-independent AI |
| langgraph | — | MIT (verified) | Reject for runtime | Large orchestration dependency; example monorepo |
| three_quarks | — | MIT (verified) | Adapt particle concepts; CPU fallback first | Three.js-bound |
| steam-audio | — | Apache-2.0 (verified) | Evaluate via clean audio abstraction | Native binary dependency; verify on Windows |
| troika | 0.54.0 | MIT (verified) | Evaluate; likely native text instead | Depends on Three.js text rendering |
| ossos | 0.0.3 | MIT (verified) | Evaluate IK/retargeting; complement Ozz | Must not replace Ozz |
| humanoit | — | not identified (no LICENSE text; LICENSES.md present, unread) | Editor reference only | Not a runtime library |
| handcraft | 1.0.0 | MIT (verified) | Asset reference; keep attribution | Blender/glTF assets, not runtime code |
| typescript-sdk (MCP) | 2.6.0 | Apache-2.0 transition (verified) | Rejected (per user instruction: no MCP) | — |

Phase 1 verified licenses from each archive's LICENSE file. Attribution must be kept in NOTICE for every MIT, Zlib, and Apache-2.0 library used.
