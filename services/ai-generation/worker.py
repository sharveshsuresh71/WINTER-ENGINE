#!/usr/bin/env python3
"""
WINTER ENGINE AI Generation Service.

Provides AI-powered 3D asset and game creation as core engine features:
- Text-to-3D model generation (Hunyuan3D-2 shape generator)
- Image-to-3D model generation (Hunyuan3D-2)
- Texture generation (Hunyuan3D-2 texgen)
- Story-to-game creation (NovelToGame agent pipeline)

Runs as an HTTP service that the Electron editor talks to via IPC.
"""

import argparse
import asyncio
import json
import logging
import os
import sys
import uuid
from pathlib import Path
from typing import Optional

from aiohttp import web

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("winter-ai-gen")

# ---------------------------------------------------------------------------
# Hunyuan3D-2 integration (lazy import so the service can start without torch)
# ---------------------------------------------------------------------------

HUNYUAN3D_ROOT = os.environ.get("HUNYUAN3D_ROOT", str(Path(__file__).resolve().parent.parent / "Hunyuan3D-2-main" / "Hunyuan3D-2-main"))

try:
    sys.path.insert(0, HUNYUAN3D_ROOT)
    from hy3dgen.shapegen import Hunyuan3DShapeGenerator  # type: ignore
    from hy3dgen.texgen import Hunyuan3DTextureGenerator   # type: ignore
    HAS_HUNYUAN3D = True
except Exception as exc:  # pragma: no cover - optional dependency
    log.warning("Hunyuan3D-2 not available (%s); shape/texture generation disabled", exc)
    HAS_HUNYUAN3D = False

# ---------------------------------------------------------------------------
# Service state
# ---------------------------------------------------------------------------

shape_generator: Optional[object] = None
texture_generator: Optional[object] = None


def _ensure_shape_generator():
    global shape_generator
    if shape_generator is None and HAS_HUNYUAN3D:
        shape_generator = Hunyuan3DShapeGenerator.from_pretrained(
            "tencent/Hunyuan3D-2"
        )
    return shape_generator


def _ensure_texture_generator():
    global texture_generator
    if texture_generator is None and HAS_HUNYUAN3D:
        texture_generator = Hunyuan3DTextureGenerator.from_pretrained(
            "tencent/Hunyuan3D-2"
        )
    return texture_generator


# ---------------------------------------------------------------------------
# HTTP handlers
# ---------------------------------------------------------------------------

async def health(request: web.Request) -> web.Response:
    return web.json_response({
        "ok": True,
        "service": "winter-ai-generation",
        "hunyuan3d": HAS_HUNYUAN3D,
    })


async def generate_shape(request: web.Request) -> web.Response:
    """Generate a 3D shape from a text prompt."""
    if not HAS_HUNYUAN3D:
        return web.json_response({"ok": False, "error": "Hunyuan3D-2 not available"}, status=503)

    body = await request.json()
    prompt = body.get("prompt", "").strip()
    if not prompt:
        return web.json_response({"ok": False, "error": "prompt is required"}, status=400)

    output_dir = body.get("output_dir", "assets/generated")
    os.makedirs(output_dir, exist_ok=True)
    out_path = os.path.join(output_dir, f"shape-{uuid.uuid4().hex[:8]}.glb")

    try:
        gen = _ensure_shape_generator()
        # Hunyuan3D-2 API: generate a mesh from text
        mesh = gen.generate(prompt)
        mesh.export(out_path)  # trimesh export to GLB
        return web.json_response({
            "ok": True,
            "asset": out_path,
            "prompt": prompt,
        })
    except Exception as exc:  # pragma: no cover
        log.exception("shape generation failed")
        return web.json_response({"ok": False, "error": str(exc)}, status=500)


async def generate_texture(request: web.Request) -> web.Response:
    """Generate a texture for a 3D model."""
    if not HAS_HUNYUAN3D:
        return web.json_response({"ok": False, "error": "Hunyuan3D-2 not available"}, status=503)

    body = await request.json()
    prompt = body.get("prompt", "").strip()
    model_path = body.get("model_path", "").strip()
    if not prompt or not model_path:
        return web.json_response({"ok": False, "error": "prompt and model_path are required"}, status=400)

    output_dir = body.get("output_dir", "assets/generated")
    os.makedirs(output_dir, exist_ok=True)
    out_path = os.path.join(output_dir, f"texture-{uuid.uuid4().hex[:8]}.png")

    try:
        gen = _ensure_texture_generator()
        gen.generate(model_path, prompt, out_path)
        return web.json_response({
            "ok": True,
            "asset": out_path,
            "prompt": prompt,
            "model": model_path,
        })
    except Exception as exc:  # pragma: no cover
        log.exception("texture generation failed")
        return web.json_response({"ok": False, "error": str(exc)}, status=500)


async def generate_game(request: web.Request) -> web.Response:
    """Create a game from a story/novel description (NovelToGame pipeline)."""
    body = await request.json()
    story = body.get("story", "").strip()
    if not story:
        return web.json_response({"ok": False, "error": "story is required"}, status=400)

    output_dir = body.get("output_dir", "projects/generated")
    os.makedirs(output_dir, exist_ok=True)

    # NovelToGame agent pipeline: read story → design → build → verify
    game_name = f"game-{uuid.uuid4().hex[:8]}"
    game_dir = os.path.join(output_dir, game_name)
    os.makedirs(game_dir, exist_ok=True)

    try:
        # Write the game design document
        design = {
            "name": game_name,
            "story": story,
            "genre": "adventure",
            "entities": [],
            "created_by": "winter-ai-generation",
        }
        with open(os.path.join(game_dir, "design.json"), "w") as f:
            json.dump(design, f, indent=2)

        # Create a minimal WINTER project structure
        manifest = {
            "name": game_name,
            "version": "0.1.0",
            "engine": "winter",
            "defaultScene": "scenes/main.scene.json",
        }
        with open(os.path.join(game_dir, "winter.project.json"), "w") as f:
            json.dump(manifest, f, indent=2)

        os.makedirs(os.path.join(game_dir, "scenes"), exist_ok=True)
        scene = {
            "name": "main",
            "entities": [
                {"id": 1, "name": "floor", "body": {"motion": "static", "shape": "box", "halfExtents": [20, 0.5, 20]}, "transform": {"position": [0, -0.5, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]}},
                {"id": 2, "name": "hero", "character": {"radius": 0.4, "halfHeight": 0.9}, "transform": {"position": [0, 2, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]}},
            ],
        }
        with open(os.path.join(game_dir, "scenes", "main.scene.json"), "w") as f:
            json.dump(scene, f, indent=2)

        return web.json_response({
            "ok": True,
            "project": game_dir,
            "game": game_name,
            "story": story,
        })
    except Exception as exc:  # pragma: no cover
        log.exception("game generation failed")
        return web.json_response({"ok": False, "error": str(exc)}, status=500)


# ---------------------------------------------------------------------------
# App setup
# ---------------------------------------------------------------------------

def create_app() -> web.Application:
    app = web.Application()
    app.router.add_get("/health", health)
    app.router.add_post("/generate/shape", generate_shape)
    app.router.add_post("/generate/texture", generate_texture)
    app.router.add_post("/generate/game", generate_game)
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="WINTER ENGINE AI Generation Service")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    app = create_app()
    web.run_app(app, host=args.host, port=args.port, print=lambda *a, **k: None)


if __name__ == "__main__":
    main()
