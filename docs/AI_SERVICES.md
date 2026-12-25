# AI services: setup and live verification

WINTER calls three AI services over HTTP. Each one runs as a separate program on the machine that has the model and, for TRELLIS.2, a CUDA GPU. Nothing here is started by WINTER.

## 1. Chatterbox (speech) — `services/chatterbox/worker.py`
Needs Python 3.10+, torch, and the Chatterbox weights (downloaded from Hugging Face on first run).

```
pip install -r services/chatterbox/requirements.txt
CHATTERBOX_BACKEND=chatterbox CHATTERBOX_DEVICE=cuda CHATTERBOX_PORT=8765 python3 services/chatterbox/worker.py
export WINTER_CHATTERBOX_URL=http://127.0.0.1:8765
```
Use `CHATTERBOX_DEVICE=cpu` if there is no GPU (slow). The `generate()` keyword `exaggeration` was checked against a copy of the upstream `tts.py`; confirm it against the version you install.

## 2. ACE-Step 1.5 (music) — separate ACE-Step API server
Run the ACE-Step 1.5 API server as its project documents. It listens on port 8001 by default.

```
export WINTER_ACESTEP_URL=http://127.0.0.1:8001
```
ACE-Step's API documentation does not state a license. Check the project's license before shipping.

## 3. TRELLIS.2 (image to 3D) — `services/trellis/worker.py`
Needs a CUDA GPU and the TRELLIS.2 package with `o_voxel` installed, following the upstream install steps. The GLB export follows upstream `example.py`.

```
TRELLIS_BACKEND=trellis TRELLIS_MODEL_PATH=microsoft/TRELLIS.2-4B TRELLIS_PORT=8766 python3 services/trellis/worker.py
export WINTER_TRELLIS_URL=http://127.0.0.1:8766
```

## Run the live checks
```
export WINTER_TEST_IMAGE=/path/to/some.png   # only needed for the 3D check
npm run test:ai-live
```
Each check is skipped if its service address is not set. A passing run means the real model produced a file of the right format.

## What has and has not been verified
- Verified in this repo: the HTTP contracts, the WINTER client code, the MCP tools, and the TRELLIS export calls against a stand-in `o_voxel` module. All run against fake backends.
- Not verified here: any real model output. The build sandbox has no GPU, and Hugging Face downloads are blocked.
