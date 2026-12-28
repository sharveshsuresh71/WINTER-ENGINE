# WINTER Engine: fix run status (cumulative zip)

Apply by copying folders over the repo, overwriting same-named files.

## Full project suite (scripts/run-engine-tests.mjs, npm test equivalent)
- 705 tests: 703 pass, 0 fail, 2 skipped (skipped by the tests themselves).
- Runner exit code: 0 on the last two runs. One earlier run exited 1 with 0 reported failures; not reproduced.
- Before this run: 685 pass, 18 fail.

## Fixed in this run
- 164 Lockfile: package-lock.json regenerated from package.json. `npm ci --dry-run` now reports no changes.
- Export tests: fake engine fixtures updated for files the exporter now requires (exporter behavior unchanged). 4 test files.
- 530 Joint matrix: the test expected rejection; the loader deliberately accepts matrix joints (glTF allows them). Test updated.
- Audio test: fake Web Audio context gained createDelay (the real engine uses it). Test fixture only.
- 242 Remote MCP: the test expected write tools over HTTP; the server is read-only by design. Test now checks write tools are hidden and refused.
- desktop:ui build run: produces the engine copy the exporter needs (generated, not in the zip).

## Still open (needs a decision or hardware)
See the chat reply.
