# Known limitations

- No desktop application exists yet. The engine runs only in browser example pages.
- Windows runtime verification is BLOCKED: this environment is Linux with no Windows machine and no Wine.
- Tauri builds are not verified on this host: WebKitGTK system libraries are missing.
- Animation is not connected to the character controller in any runtime.
- Audio, navigation, input, scripting, particles and the editor have no runtime callers.
- WASM heap measurements are page-granular, not byte-level leak proof.
- WebGL context loss is not handled by the renderer.
- Physics bodies are not linked to ECS entities.
- `src/game/runtime/character-motor.ts` is unused by runtime code.
- No GPU performance or FPS figures have been measured on the target RTX 3050.
