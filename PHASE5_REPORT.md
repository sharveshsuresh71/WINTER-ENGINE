# Phase 5 — AI assistant core (partial)

## Built and tested
- **Provider client** (src/cli/ai/provider.ts): OpenAI-compatible chat requests for hosted APIs and local servers. Timeouts, cancellation, HTTP error reporting, and API-key redaction in every error. The key is read from a named environment variable and never written to a file.
- **Engine tools** (src/cli/ai/tools.ts): strict zod validation of inputs; read_file and write_files; containment through safeTarget (symlinks included); duplicate-path rejection; approval required for every write, with overwrites reported to the approver; atomic temp-then-rename writes; rollback of earlier files when a later step fails.
- **Tests**: 10 in test/phase5-assistant.test.js, against a local mock server for the provider. All pass.

## NOT done
- **Real provider calls were not tested.** No API key here. The mock server proves the protocol handling, not any real provider's behaviour.
- **Secure key storage** is environment-variable only. The Windows Credential Manager / DPAPI integration is not built.
- **Streaming, the model-selection UI, the provider-test button, and the editor assistant panel** are not built (these are Phase 6 items).
- **Plan-execute-verify workflow** (the planner that decides which tools to call) is not built. The tools exist; nothing drives them yet.
- **Rollback is tested for write failures only**, not for validation or build failures.
- **Engine-level operations** (create scene, add entity, configure material) are not wired. The tools only read and write files.

## Phases 3 and 4
Not started. Phase 3 (visual quality) needs the quality presets wired into the renderer and browser tests run. Phase 4 (gameplay) needs a running game to verify against.
