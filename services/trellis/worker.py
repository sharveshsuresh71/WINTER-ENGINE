"""HTTP job worker that wraps Microsoft TRELLIS.2 (image to 3D). Standard library only.

Runs as a separate process. WINTER talks to it only over HTTP.

Routes:
  GET  /health                      -> {"ok": true, "backend": "..."}
  POST /jobs                        body {"image": "<base64 PNG or JPEG>", "seed"?: int}
                                    -> 202 {"id": str, "status": "queued"}
  GET  /jobs/<id>                   -> {"id", "status": queued|running|done|failed, "error"?}
  GET  /jobs/<id>/model             -> model/gltf-binary bytes once done

Backends (CHATTERBOX-style selection via TRELLIS_BACKEND):
  trellis  real pipeline: trellis2.pipelines.Trellis2ImageTo3DPipeline.from_pretrained(path).run(image, seed=...),
           then o_voxel.postprocess.to_glb(...) and glb.export(path, extension_webp=True), as in upstream example.py
  fake     returns a minimal valid GLB; used by the contract tests

Jobs run one at a time on one worker thread, since the pipeline holds the GPU.
"""
import base64
import binascii
import io
import json
import os
import queue
import struct
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_IMAGE_BYTES = 20 * 1024 * 1024


def minimal_glb():
    """A valid, empty glTF 2.0 binary: header plus one JSON chunk."""
    json_chunk = json.dumps({"asset": {"version": "2.0"}, "scenes": [{"nodes": []}], "scene": 0}).encode("utf-8")
    json_chunk += b" " * (-len(json_chunk) % 4)
    total = 12 + 8 + len(json_chunk)
    return b"glTF" + struct.pack("<II", 2, total) + struct.pack("<I4s", len(json_chunk), b"JSON") + json_chunk


def image_kind(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    return None


class FakeBackend:
    name = "fake"

    def run(self, image_bytes, seed):
        if b"FAIL" in image_bytes:
            raise RuntimeError("fake backend asked to fail")
        return minimal_glb()


class TrellisBackend:
    name = "trellis"

    def __init__(self, path):
        from trellis2.pipelines import Trellis2ImageTo3DPipeline  # imported lazily: heavy, GPU-only
        from PIL import Image
        self.Image = Image
        self.pipeline = Trellis2ImageTo3DPipeline.from_pretrained(path)
        self.pipeline.cuda()

    def run(self, image_bytes, seed):
        image = self.Image.open(io.BytesIO(image_bytes)).convert("RGB")
        meshes = self.pipeline.run(image, seed=seed)
        return self.export_glb(meshes)

    def export_glb(self, meshes):
        """Same calls as upstream example.py: simplify, then o_voxel.postprocess.to_glb, then export."""
        import os
        import tempfile
        import o_voxel

        mesh = meshes[0]
        mesh.simplify(16777216)  # nvdiffrast limit, from upstream
        glb = o_voxel.postprocess.to_glb(
            vertices=mesh.vertices,
            faces=mesh.faces,
            attr_volume=mesh.attrs,
            coords=mesh.coords,
            attr_layout=mesh.layout,
            voxel_size=mesh.voxel_size,
            aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],
            decimation_target=1000000,
            texture_size=4096,
            remesh=True,
            remesh_band=1,
            remesh_project=0,
            verbose=False,
        )
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "out.glb")
            glb.export(path, extension_webp=True)
            with open(path, "rb") as f:
                return f.read()


def make_backend():
    choice = os.environ.get("TRELLIS_BACKEND", "fake")
    if choice == "fake":
        return FakeBackend()
    if choice == "trellis":
        return TrellisBackend(os.environ.get("TRELLIS_MODEL_PATH", "microsoft/TRELLIS.2-4B"))
    raise SystemExit(f"unknown TRELLIS_BACKEND: {choice}")


class Jobs:
    def __init__(self, backend):
        self.backend = backend
        self.jobs = {}
        self.lock = threading.Lock()
        self.queue = queue.Queue()
        threading.Thread(target=self._run, daemon=True).start()

    def submit(self, image_bytes, seed):
        job_id = uuid.uuid4().hex
        with self.lock:
            self.jobs[job_id] = {"id": job_id, "status": "queued", "error": None, "model": None}
        self.queue.put((job_id, image_bytes, seed))
        return job_id

    def get(self, job_id):
        with self.lock:
            job = self.jobs.get(job_id)
            return dict(job) if job else None

    def _run(self):
        while True:
            job_id, image_bytes, seed = self.queue.get()
            self._set(job_id, status="running")
            try:
                self._set(job_id, status="done", model=self.backend.run(image_bytes, seed))
            except Exception as exc:
                self._set(job_id, status="failed", error=str(exc))

    def _set(self, job_id, **fields):
        with self.lock:
            self.jobs[job_id].update(fields)


def make_handler(jobs, backend):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code, body, ctype="application/json"):
            payload = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("content-type", ctype)
            self.send_header("content-length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            parts = self.path.split("?")[0].strip("/").split("/")
            if parts == ["health"]:
                return self._send(200, {"ok": True, "backend": backend.name})
            if len(parts) >= 2 and parts[0] == "jobs":
                job = jobs.get(parts[1])
                if job is None:
                    return self._send(404, {"error": "unknown job"})
                if len(parts) == 2:
                    return self._send(200, {k: job[k] for k in ("id", "status", "error")})
                if len(parts) == 3 and parts[2] == "model":
                    if job["status"] != "done":
                        return self._send(409, {"error": f"job is {job['status']}"})
                    return self._send(200, job["model"], "model/gltf-binary")
            return self._send(404, {"error": "not found"})

        def do_POST(self):
            if self.path.split("?")[0] != "/jobs":
                return self._send(404, {"error": "not found"})
            length = int(self.headers.get("content-length", "0"))
            if length > MAX_IMAGE_BYTES * 2:
                return self._send(413, {"error": "request is too large"})
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
                image_bytes = base64.b64decode(body.get("image", ""), validate=True)
            except (ValueError, binascii.Error):
                return self._send(400, {"error": "body must be JSON with a base64 image"})
            if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
                return self._send(400, {"error": "image is empty or too large"})
            if image_kind(image_bytes) is None:
                return self._send(400, {"error": "image must be PNG or JPEG"})
            seed = body.get("seed", 42)
            if not isinstance(seed, int):
                return self._send(400, {"error": "seed must be an integer"})
            job_id = jobs.submit(image_bytes, seed)
            return self._send(202, {"id": job_id, "status": "queued"})

        def log_message(self, *args):
            pass

    return Handler


def main():
    port = int(os.environ.get("TRELLIS_PORT", "8766"))
    backend = make_backend()
    jobs = Jobs(backend)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(jobs, backend))
    print(f"listening {server.server_address[1]}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
