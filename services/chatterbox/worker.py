"""HTTP job worker that wraps Chatterbox TTS (Resemble AI, MIT).

Runs as a separate process. WINTER talks to it only over HTTP. Standard library only.

Routes:
  GET  /health                 -> {"ok": true, "backend": "..."}
  POST /jobs                   body {"text": str, "voicePrompt"?: str, "exaggeration"?: float}
                               -> 202 {"id": str, "status": "queued"}
  GET  /jobs/<id>              -> {"id", "status": queued|running|done|failed, "error"?}
  GET  /jobs/<id>/audio        -> audio/wav bytes once status is done

Backends (choose with CHATTERBOX_BACKEND):
  chatterbox  real model: chatterbox.tts.ChatterboxTTS.from_pretrained(device=...)
  fake        deterministic tone, no model; used by the contract tests

Jobs run one at a time on a single worker thread, since the model holds the GPU.
"""
import io
import json
import math
import os
import queue
import struct
import sys
import threading
import uuid
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_TEXT = 2000


class FakeBackend:
    name = "fake"
    sample_rate = 24000

    def generate(self, text, voice_prompt=None, exaggeration=None):
        if "FAIL" in text:
            raise RuntimeError("fake backend asked to fail")
        seconds = min(4.0, 0.05 * max(1, len(text)))
        n = int(self.sample_rate * seconds)
        return [0.2 * math.sin(2 * math.pi * 440 * i / self.sample_rate) for i in range(n)]


class ChatterboxBackend:
    """Wraps the upstream model. Keyword names beyond audio_prompt_path are not verified upstream."""
    name = "chatterbox"

    def __init__(self, device):
        from chatterbox.tts import ChatterboxTTS  # imported lazily: the package is heavy
        self.model = ChatterboxTTS.from_pretrained(device=device)
        self.sample_rate = self.model.sr

    def generate(self, text, voice_prompt=None, exaggeration=None):
        kwargs = {}
        if voice_prompt:
            kwargs["audio_prompt_path"] = voice_prompt
        if exaggeration is not None:
            kwargs["exaggeration"] = exaggeration
        wav = self.model.generate(text, **kwargs)
        return wav.squeeze().detach().cpu().tolist()


def make_backend():
    choice = os.environ.get("CHATTERBOX_BACKEND", "fake")
    if choice == "fake":
        return FakeBackend()
    if choice == "chatterbox":
        return ChatterboxBackend(os.environ.get("CHATTERBOX_DEVICE", "cuda"))
    raise SystemExit(f"unknown CHATTERBOX_BACKEND: {choice}")


def to_wav(samples, sample_rate):
    """Encodes float samples in [-1, 1] as 16-bit mono WAV."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        frames = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, s)) * 32767)) for s in samples)
        w.writeframes(frames)
    return buf.getvalue()


class Jobs:
    def __init__(self, backend):
        self.backend = backend
        self.jobs = {}
        self.lock = threading.Lock()
        self.queue = queue.Queue()
        threading.Thread(target=self._run, daemon=True).start()

    def submit(self, params):
        job_id = uuid.uuid4().hex
        with self.lock:
            self.jobs[job_id] = {"id": job_id, "status": "queued", "error": None, "audio": None}
        self.queue.put((job_id, params))
        return job_id

    def get(self, job_id):
        with self.lock:
            job = self.jobs.get(job_id)
            return dict(job) if job else None

    def _run(self):
        while True:
            job_id, params = self.queue.get()
            self._set(job_id, status="running")
            try:
                samples = self.backend.generate(params["text"], params.get("voicePrompt"), params.get("exaggeration"))
                self._set(job_id, status="done", audio=to_wav(samples, self.backend.sample_rate))
            except Exception as exc:  # report any model failure on the job, not the server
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
                if len(parts) == 3 and parts[2] == "audio":
                    if job["status"] != "done":
                        return self._send(409, {"error": f"job is {job['status']}"})
                    return self._send(200, job["audio"], "audio/wav")
            return self._send(404, {"error": "not found"})

        def do_POST(self):
            if self.path.split("?")[0] != "/jobs":
                return self._send(404, {"error": "not found"})
            try:
                length = int(self.headers.get("content-length", "0"))
                body = json.loads(self.rfile.read(length) or b"{}")
            except (ValueError, json.JSONDecodeError):
                return self._send(400, {"error": "body must be JSON"})
            text = body.get("text")
            if not isinstance(text, str) or not text.strip():
                return self._send(400, {"error": "text is required"})
            if len(text) > MAX_TEXT:
                return self._send(400, {"error": f"text is longer than {MAX_TEXT} characters"})
            job_id = jobs.submit({"text": text, "voicePrompt": body.get("voicePrompt"), "exaggeration": body.get("exaggeration")})
            return self._send(202, {"id": job_id, "status": "queued"})

        def log_message(self, *args):
            pass

    return Handler


def main():
    port = int(os.environ.get("CHATTERBOX_PORT", "8765"))
    backend = make_backend()
    jobs = Jobs(backend)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(jobs, backend))
    print(f"listening {server.server_address[1]}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
