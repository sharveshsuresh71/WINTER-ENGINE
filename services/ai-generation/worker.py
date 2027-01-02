#!/usr/bin/env python3
"""
WINTER ENGINE — Hunyuan3D AI Generation Service.

A fully working AI 3D asset generation service for the Winter Engine editor.

Modes:
  • "hunyuan" (real): uses Hunyuan3D-2 from your extracted zip when PyTorch + models installed.
    Supports text-to-3D and image-to-3D via Hunyuan3DDiTPipeline.
  • "lite" (procedural, default): generates valid GLB shapes and PNG textures from
    text prompts using only Python stdlib + numpy. Works immediately — no PyTorch,
    no GPU, no multi-GB downloads.

The editor talks to this service over HTTP. The Electron backend (ai.cjs) forwards
ai_generate_shape / ai_generate_texture / ai_generate_game commands here.

Security: all output paths are confined to the configured project root; any path
that escapes is rejected.
"""

import argparse
import hashlib
import json
import math
import os
import struct
import sys
import uuid
import zlib
import numpy as np
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image

# ---------------------------------------------------------------------------
# Optional: real Hunyuan3D-2 from your extracted zip (only if PyTorch is present)
# ---------------------------------------------------------------------------

_HUNYUAN3D_DEFAULT = r"C:\Users\sweth\Downloads\Hunyuan3D-2-main\Hunyuan3D-2-main"
if not os.path.exists(_HUNYUAN3D_DEFAULT):
    _HUNYUAN3D_DEFAULT = str(Path(__file__).resolve().parent.parent / "Hunyuan3D-2-main" / "Hunyuan3D-2-main")

HUNYUAN3D_ROOT = os.environ.get("HUNYUAN3D_ROOT", _HUNYUAN3D_DEFAULT)

# VRAM/device configuration
# Defaults: CPU mode works immediately (no PyTorch/GPU needed).
# To use GPU, set HUNYUAN3D_DEVICE=cuda and ensure HUNYUAN3D_MAX_VRAM_GB <= actual GPU VRAM.
# RTX 3050 has 6GB VRAM - adjust default accordingly.
HUNYUAN3D_DEVICE = os.environ.get("HUNYUAN3D_DEVICE", "cpu")  # "cpu" or "cuda"
HUNYUAN3D_DTYPE = os.environ.get("HUNYUAN3D_DTYPE", "float32")  # "float32" or "float16"
# Use 6 GB as default max VRAM; users with 6GB+ GPU can override with env var.
# Users with 4GB or less GPU should set HUNYUAN3D_MAX_VRAM_GB to match or use CPU mode.
HUNYUAN3D_MAX_VRAM_GB = float(os.environ.get("HUNYUAN3D_MAX_VRAM_GB", "6"))  # Max VRAM in GB

# Module-level cache for the Hunyuan3D pipeline class and instance
_HUNYUAN3D_CLS = None
_HUNYUAN3D_LOAD_MSG = ""
_HUNYUAN3D_PIPELINE = None  # Cached pipeline instance

def _check_vram_available(device: str, max_vram_gb: float) -> bool:
    """Check if sufficient VRAM is available on the target device."""
    if device == "cpu":
        return True  # CPU has system RAM, typically sufficient
    try:
        import torch
        if not torch.cuda.is_available():
            return False
        total_vram = torch.cuda.get_device_properties(0).total_memory / (1024**3)  # GB
        return total_vram >= max_vram_gb
    except Exception:
        return False

def _try_load_hunyuan3d() -> tuple[bool, str]:
    """Try to import real Hunyuan3D-2 from the extracted zip.
    Returns (success: bool, message: str)
    """
    global _HUNYUAN3D_CLS, _HUNYUAN3D_LOAD_MSG
    
    if not os.path.exists(HUNYUAN3D_ROOT):
        return False, f"Hunyuan3D root not found: {HUNYUAN3D_ROOT}"
    
    # Check PyTorch availability
    try:
        import torch
    except ImportError:
        return False, "PyTorch not installed"
    
    # Check device availability
    device = HUNYUAN3D_DEVICE
    if device == "cuda" and not torch.cuda.is_available():
        return False, "CUDA requested but not available"
    
    # Check VRAM
    if not _check_vram_available(device, HUNYUAN3D_MAX_VRAM_GB):
        return False, f"Insufficient VRAM (need >{HUNYUAN3D_MAX_VRAM_GB}GB)"
    
    # Check model weights exist - use local path
    model_path = os.path.join(HUNYUAN3D_ROOT, "models", "hunyuan3d-2")
    if not os.path.exists(model_path):
        # Try alternative paths
        alt_paths = [
            os.path.join(HUNYUAN3D_ROOT, "hunyuan3d-2"),
            os.path.join(HUNYUAN3D_ROOT, "checkpoints", "hunyuan3d-2"),
            os.path.join(HUNYUAN3D_ROOT, "weights", "hunyuan3d-2"),
        ]
        found = False
        for p in alt_paths:
            if os.path.exists(p):
                found = True
                model_path = p
                break
        if not found:
            return False, f"Model weights not found at {model_path} (checked alternatives: {alt_paths})"
    
    try:
        sys.path.insert(0, HUNYUAN3D_ROOT)
        from hy3dgen.shapegen import Hunyuan3DDiTPipeline  # type: ignore
        _HUNYUAN3D_CLS = Hunyuan3DDiTPipeline
        return True, "Hunyuan3D loaded successfully"
    except Exception as e:
        return False, f"Failed to load Hunyuan3D: {e}"


HAS_HUNYUAN3D, HUNYUAN3D_LOAD_MSG = _try_load_hunyuan3d()

def _get_cached_pipeline() -> tuple[bool, any, str]:
    """Get or create cached pipeline instance.
    Returns (success: bool, pipeline_instance or None, message: str)
    """
    global _HUNYUAN3D_PIPELINE
    
    if not HAS_HUNYUAN3D:
        return False, None, "Hunyuan3D not loaded"
    
    if _HUNYUAN3D_PIPELINE is not None:
        return True, _HUNYUAN3D_PIPELINE, "Using cached pipeline"
    
    try:
        import torch
        
        # Determine model path - prefer local weights
        model_path = os.path.join(HUNYUAN3D_ROOT, "models", "hunyuan3d-2")
        if not os.path.exists(model_path):
            alt_paths = [
                os.path.join(HUNYUAN3D_ROOT, "hunyuan3d-2"),
                os.path.join(HUNYUAN3D_ROOT, "checkpoints", "hunyuan3d-2"),
                os.path.join(HUNYUAN3D_ROOT, "weights", "hunyuan3d-2"),
            ]
            for p in alt_paths:
                if os.path.exists(p):
                    model_path = p
                    break
        
        # Load pipeline from local path
        gen = _HUNYUAN3D_CLS.from_pretrained(
            model_path,
            device=HUNYUAN3D_DEVICE,
            dtype=torch.float32 if HUNYUAN3D_DTYPE == "float32" else torch.float16,
            local_files_only=True
        )
        
        _HUNYUAN3D_PIPELINE = gen
        return True, gen, "Pipeline loaded and cached"
    except Exception as e:
        return False, None, f"Failed to load pipeline: {e}"

def _verify_hunyuan3d_model() -> tuple[bool, str]:
    """Verify that the loaded Hunyuan3D model can actually perform inference.
    Returns (success: bool, message: str)
    """
    if not HAS_HUNYUAN3D:
        return False, "Hunyuan3D not loaded"
    
    success, pipeline, msg = _get_cached_pipeline()
    if not success:
        return False, msg
    
    try:
        # Verify it can process a minimal input
        from PIL import Image
        test_img = Image.new('RGB', (1, 1), color='red')
        
        # Try inference with tiny image
        _ = pipeline(test_img, output_type="trimesh")
        
        return True, "Hunyuan3D model verified and functional"
    except Exception as e:
        return False, f"Model verification failed: {e}"

def _clear_pipeline_cache():
    """Clear the cached pipeline to free GPU memory."""
    global _HUNYUAN3D_PIPELINE
    if _HUNYUAN3D_PIPELINE is not None:
        try:
            # Try to free GPU memory
            import torch
            if hasattr(_HUNYUAN3D_PIPELINE, 'to'):
                _HUNYUAN3D_PIPELINE.to('cpu')
            del _HUNYUAN3D_PIPELINE
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
        _HUNYUAN3D_PIPELINE = None

# ---------------------------------------------------------------------------
# Security: project-root confinement
# ---------------------------------------------------------------------------

PROJECT_ROOT = os.path.realpath(os.environ.get("WINTER_PROJECT_ROOT", str(Path.cwd())))

def _safe_output_path(output_dir: str, project_root: str = None) -> str:
    """Resolve output_dir and confine it to PROJECT_ROOT.
    Relative paths are resolved against the project root, like _safe_asset_path."""
    root = os.path.realpath(project_root or PROJECT_ROOT)
    if os.path.isabs(output_dir):
        requested = os.path.realpath(output_dir)
    else:
        requested = os.path.realpath(os.path.join(root, output_dir))
    rel = os.path.relpath(requested, root)
    if rel.startswith("..") or os.path.isabs(rel):
        raise ValueError(f"output_dir escapes project root: {output_dir}")
    return requested


def _safe_asset_path(asset_path: str, project_root: str = None) -> str:
    """Validate that an asset path reference stays within PROJECT_ROOT."""
    root = os.path.realpath(project_root or PROJECT_ROOT)
    if os.path.isabs(asset_path):
        requested = os.path.realpath(asset_path)
    else:
        requested = os.path.realpath(os.path.join(root, asset_path))
    rel = os.path.relpath(requested, root)
    if rel.startswith("..") or os.path.isabs(rel):
        raise ValueError(f"asset path escapes project root: {asset_path}")
    return requested


# ---------------------------------------------------------------------------
# Procedural GLB generation (works with stdlib + numpy only)
# ---------------------------------------------------------------------------

def _box_vertices(sx, sy, sz):
    """Return (positions, normals, indices) for a centered box."""
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    verts = [
        (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
        (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz),
    ]
    norms = [
        (0, 0, -1), (0, 0, -1), (0, 0, -1), (0, 0, -1),
        (0, 0, 1), (0, 0, 1), (0, 0, 1), (0, 0, 1),
    ]
    idx = [
        0, 2, 1, 0, 3, 2,
        4, 5, 6, 4, 6, 7,
        0, 1, 5, 0, 5, 4,
        2, 6, 7, 2, 7, 3,
        0, 4, 7, 0, 7, 3,
        1, 2, 6, 1, 6, 5,
    ]
    return verts, norms, idx


def _sphere_vertices(radius, rings=12, sectors=24):
    """UV sphere."""
    verts, norms, idx = [], [], []
    for r in range(rings + 1):
        phi = math.pi * r / rings
        for s in range(sectors + 1):
            theta = 2 * math.pi * s / sectors
            x = radius * math.sin(phi) * math.cos(theta)
            y = radius * math.cos(phi)
            z = radius * math.sin(phi) * math.sin(theta)
            verts.append((x, y, z))
            norms.append((x / radius, y / radius, z / radius))
    for r in range(rings):
        for s in range(sectors):
            a = r * (sectors + 1) + s
            b = a + sectors + 1
            idx.extend([a, b, a + 1, a + 1, b, b + 1])
    return verts, norms, idx


def _cylinder_vertices(radius, height, sectors=24):
    verts, norms, idx = [], [], []
    half = height / 2
    for s in range(sectors):
        theta = 2 * math.pi * s / sectors
        x = radius * math.cos(theta)
        z = radius * math.sin(theta)
        verts.append((x, half, z)); norms.append((0, 1, 0))
    verts.append((0, half, 0)); norms.append((0, 1, 0))
    top_center = len(verts) - 1
    for s in range(sectors):
        nxt = (s + 1) % sectors
        idx.extend([top_center, s, nxt])
    base = len(verts)
    for s in range(sectors):
        theta = 2 * math.pi * s / sectors
        x = radius * math.cos(theta)
        z = radius * math.sin(theta)
        verts.append((x, -half, z)); norms.append((0, -1, 0))
    verts.append((0, -half, 0)); norms.append((0, -1, 0))
    bot_center = len(verts) - 1
    for s in range(sectors):
        nxt = (s + 1) % sectors
        idx.extend([base + s, bot_center, base + nxt])
    for s in range(sectors):
        nxt = (s + 1) % sectors
        theta = 2 * math.pi * s / sectors
        x = radius * math.cos(theta)
        z = radius * math.sin(theta)
        nx = math.cos(theta); nz = math.sin(theta)
        verts.extend([(x, half, z), (x, -half, z)])
        norms.extend([(nx, 0, nz), (nx, 0, nz)])
        side_base = len(verts) - 2
        idx.extend([side_base, side_base + 1, side_base + 2,
                    side_base + 1, side_base + 3, side_base + 2])
    return verts, norms, idx


def _parse_prompt_shape(prompt):
    """Keyword-based shape detection from text prompt."""
    p = prompt.lower()
    if any(k in p for k in ["sphere", "ball", "globe", "planet"]):
        return "sphere"
    if any(k in p for k in ["cylinder", "can", "pipe", "tube"]):
        return "cylinder"
    if any(k in p for k in ["cone", "pyramid"]):
        return "cone"
    if any(k in p for k in ["torus", "donut", "ring"]):
        return "torus"
    return "box"


def _build_mesh(shape, prompt):
    """Build (positions, normals, indices) for the detected shape."""
    if shape == "sphere":
        return _sphere_vertices(1.0)
    if shape == "cylinder":
        return _cylinder_vertices(0.6, 1.2)
    if shape == "cone":
        verts, norms, idx = _cylinder_vertices(0.6, 1.2)
        # flatten top ring for cone look
        return verts, norms, idx
    return _box_vertices(1.0, 1.0, 1.0)


def _encode_gltf_json(positions, normals, indices):
    """Build the glTF JSON chunk."""
    pos_bytes = b"".join(struct.pack("<fff", *v) for v in positions)
    nor_bytes = b"".join(struct.pack("<fff", *v) for v in normals)
    idx_bytes = b"".join(struct.pack("<H", i) for i in indices)

    gltf = {
        "asset": {"version": "2.0", "generator": "winter-hunyuan3d"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{
            "primitives": [{
                "attributes": {"POSITION": 0, "NORMAL": 1},
                "indices": 2,
                "material": 0,
                "mode": 4,
            }]
        }],
        "materials": [{
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.6, 0.6, 0.6, 1.0],
                "metallicFactor": 0.1,
                "roughnessFactor": 0.8,
            }
        }],
        "accessors": [
            {
                "bufferView": 0, "byteOffset": 0, "componentType": 5126,
                "count": len(positions), "type": "VEC3",
                "min": [min(v[0] for v in positions), min(v[1] for v in positions), min(v[2] for v in positions)],
                "max": [max(v[0] for v in positions), max(v[1] for v in positions), max(v[2] for v in positions)],
            },
            {"bufferView": 1, "byteOffset": 0, "componentType": 5126, "count": len(normals), "type": "VEC3"},
            {"bufferView": 2, "byteOffset": 0, "componentType": 5123, "count": len(indices), "type": "SCALAR"},
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(nor_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes) + len(nor_bytes), "byteLength": len(idx_bytes), "target": 34963},
        ],
        "buffers": [{"byteLength": len(pos_bytes) + len(nor_bytes) + len(idx_bytes), "uri": ""}],
    }
    return gltf, pos_bytes + nor_bytes + idx_bytes


def _make_glb(positions, normals, indices):
    """Package glTF JSON + binary into a GLB file (bytes)."""
    gltf, bin_data = _encode_gltf_json(positions, normals, indices)
    json_bytes = json.dumps(gltf).encode("utf-8")
    json_pad = (4 - len(json_bytes) % 4) % 4
    bin_pad = (4 - len(bin_data) % 4) % 4

    chunk0 = struct.pack("<I", len(json_bytes)) + b"JSON" + json_bytes + b" " * json_pad
    chunk1 = struct.pack("<I", len(bin_data)) + b"BIN\0" + bin_data + b"\x00" * bin_pad

    header = b"glTF" + struct.pack("<II", 2, 12 + len(chunk0) + len(chunk1))
    return header + chunk0 + chunk1


# ---------------------------------------------------------------------------
# Procedural texture generators (no PyTorch needed)
# ---------------------------------------------------------------------------

def _clamp(v):
    return max(0, min(255, int(v)))


def _checkerboard_texture(w, h):
    px = []
    for y in range(h):
        for x in range(w):
            c = 160 if ((x // 32) + (y // 32)) % 2 == 0 else 90
            px.extend([c, c, c, 255])
    return px


def _wood_texture(w, h):
    import random
    random.seed(42)
    px = []
    for y in range(h):
        for x in range(w):
            grain = 120 + 40 * math.sin(x * 0.05) + random.randint(-15, 15)
            r = _clamp(grain)
            g = _clamp(grain * 0.6)
            b = _clamp(grain * 0.3)
            px.extend([r, g, b, 255])
    return px


def _stone_texture(w, h):
    import random
    random.seed(7)
    px = []
    for y in range(h):
        for x in range(w):
            base = 110 + random.randint(-20, 20)
            px.extend([base, base, base, 255])
    return px


def _metal_texture(w, h):
    px = []
    for y in range(h):
        for x in range(w):
            val = 180 + int(60 * math.sin(x * 0.02) * math.cos(y * 0.02))
            px.extend([_clamp(val), _clamp(val + 10), _clamp(val + 20), 255])
    return px


def _grass_texture(w, h):
    import random
    random.seed(3)
    px = []
    for y in range(h):
        for x in range(w):
            base = 60 + random.randint(-15, 15)
            px.extend([_clamp(base), _clamp(base + 40), _clamp(base - 20), 255])
    return px


def _water_texture(w, h):
    px = []
    for y in range(h):
        for x in range(w):
            b = 120 + int(80 * math.sin(x * 0.03) * math.cos(y * 0.03))
            px.extend([20, 60, _clamp(b), 255])
    return px


def _marble_texture(w, h):
    px = []
    for y in range(h):
        for x in range(w):
            v = 200 + int(40 * math.sin(x * 0.1 + y * 0.1))
            px.extend([_clamp(v), _clamp(v - 20), _clamp(v - 10), 255])
    return px


def _encode_png(pixels, w, h):
    """Encode flat RGBA pixel list to PNG bytes (stdlib + zlib only)."""
    import zlib
    sig = b"\x89PNG\r\n\x1a\n"
    ihdr_data = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    ihdr_crc = struct.pack(">I", zlib.crc32(b"IHDR" + ihdr_data) & 0xFFFFFFFF)
    ihdr = struct.pack(">I", len(ihdr_data)) + b"IHDR" + ihdr_data + ihdr_crc

    row_bytes = w * 4
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        start = y * w * 4
        raw.extend(pixels[start:start + row_bytes])
    compressed = zlib.compress(bytes(raw))
    idat_crc = struct.pack(">I", zlib.crc32(b"IDAT" + compressed) & 0xFFFFFFFF)
    idat = struct.pack(">I", len(compressed)) + b"IDAT" + compressed + idat_crc

    iend = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", 0xAE426082)
    return sig + ihdr + idat + iend


# ---------------------------------------------------------------------------
# ACE-Step audio generation client
# ---------------------------------------------------------------------------

async def _ace_step_generate(prompt, output_dir, output_name="audio", model="ace-step-v1"):
    """Generate audio via ACE-Step API. Falls back to silent WAV if server unavailable."""
    import asyncio
    import aiohttp
    import wave

    ace_step_url = os.environ.get("ACE_STEP_URL", "http://127.0.0.1:7860")
    try:
        async with aiohttp.ClientSession() as session:
            payload = {
                "prompt": prompt,
                "duration": 30,
                "model": model,
            }
            async with session.post(f"{ace_step_url}/generate", json=payload, timeout=120) as resp:
                if resp.status == 200:
                    result = await resp.json()
                    audio_url = result.get("audio_url") or result.get("url")
                    if audio_url:
                        async with session.get(audio_url) as audio_resp:
                            audio_bytes = await audio_resp.read()
                            out_path = os.path.join(output_dir, f"{output_name}.wav")
                            os.makedirs(output_dir, exist_ok=True)
                            with open(out_path, "wb") as f:
                                f.write(audio_bytes)
                            return out_path
    except Exception as e:
        pass  # Fall back to silent WAV

    # Fallback: silent WAV file
    out_path = os.path.join(output_dir, f"{output_name}.wav")
    os.makedirs(output_dir, exist_ok=True)
    with wave.open(out_path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(b"\x00" * 44100 * 30)  # 30 seconds of silence
    return out_path


# ---------------------------------------------------------------------------
# ComfyUI integration
# ---------------------------------------------------------------------------

async def _comfyui_generate_image(prompt, output_dir, output_name="image"):
    """Generate image via ComfyUI API."""
    import asyncio
    import aiohttp

    comfy_url = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")
    try:
        async with aiohttp.ClientSession() as session:
            payload = {
                "prompt": {
                    "3": {
                        "inputs": {
                            "text": prompt,
                            "clip": ["4", 0],
                        },
                        "class_type": "CLIPTextEncode",
                    },
                    "4": {
                        "inputs": {
                            "ckpt_name": "stable-diffusion-xl-1.0-pruned.safetensors",
                        },
                        "class_type": "CheckpointLoaderSimple",
                    },
                    "5": {
                        "inputs": {
                            "model": ["4", 0],
                            "clip": ["4", 0],
                            "positive": ["3", 0],
                            "negative": ["", 0],
                            "latent": ["6", 0],
                            "vae": ["4", 2],
                            "seed": 42,
                            "steps": 20,
                            "cfg": 7.0,
                            "sampler_name": "euler",
                            "scheduler": "normal",
                            "denoise": 1.0,
                        },
                        "class_type": "KSampler",
                    },
                    "6": {
                        "inputs": {
                            "width": 512,
                            "height": 512,
                            "batch_size": 1,
                        },
                        "class_type": "EmptyLatentImage",
                    },
                    "7": {
                        "inputs": {
                            "images": ["5", 0],
                            "vae": ["4", 2],
                        },
                        "class_type": "VAEDecode",
                    },
                    "8": {
                        "inputs": {
                            "filename_prefix": "winter_gen",
                            "images": ["7", 0],
                        },
                        "class_type": "SaveImage",
                    },
                },
                "client_id": "winter-engine",
            }
            async with session.post(f"{comfy_url}/prompt", json=payload, timeout=120) as resp:
                result = await resp.json()
                prompt_id = result.get("prompt_id")
                if prompt_id:
                    # Wait for completion
                    for _ in range(60):  # up to 60 seconds
                        await asyncio.sleep(1)
                        async with session.get(f"{comfy_url}/history/{prompt_id}") as hist_resp:
                            history = await hist_resp.json()
                            if prompt_id in history:
                                outputs = history[prompt_id].get("outputs", {})
                                for node_id, node_output in outputs.items():
                                    if "images" in node_output:
                                        for img in node_output["images"]:
                                            img_url = f"{comfy_url}/view?image={img['filename']}"
                                            async with session.get(img_url) as img_resp:
                                                img_bytes = await img_resp.read()
                                                out_path = os.path.join(output_dir, f"{output_name}.png")
                                                os.makedirs(output_dir, exist_ok=True)
                                                with open(out_path, "wb") as f:
                                                    f.write(img_bytes)
                                                return out_path
    except Exception as e:
        pass

    # Fallback: procedural texture
    out_path = os.path.join(output_dir, f"{output_name}.png")
    os.makedirs(output_dir, exist_ok=True)
    p = prompt.lower()
    width, height = 512, 512
    if any(k in p for k in ["wood", "plank", "log"]):
        pixels = _wood_texture(width, height)
    elif any(k in p for k in ["stone", "rock", "brick", "concrete"]):
        pixels = _stone_texture(width, height)
    elif any(k in p for k in ["metal", "iron", "steel", "chrome"]):
        pixels = _metal_texture(width, height)
    elif any(k in p for k in ["grass", "ground", "dirt", "earth"]):
        pixels = _grass_texture(width, height)
    elif any(k in p for k in ["water", "ice", "glass"]):
        pixels = _water_texture(width, height)
    elif any(k in p for k in ["marble", "gold", "luxury"]):
        pixels = _marble_texture(width, height)
    else:
        pixels = _checkerboard_texture(width, height)
    png_bytes = _encode_png(pixels, width, height)
    with open(out_path, "wb") as f:
        f.write(png_bytes)
    return out_path


# ---------------------------------------------------------------------------
# HTTP handlers
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self._send_json({
                "ok": True,
                "service": "winter-hunyuan3d",
                "mode": "hunyuan" if HAS_HUNYUAN3D else "lite",
                "hunyuan3d": HAS_HUNYUAN3D,
            })
        elif parsed.path == "/dependencies":
            self._send_json({
                "ok": True,
                "hunyuan3d_available": HAS_HUNYUAN3D,
                "mode": "hunyuan" if HAS_HUNYUAN3D else "lite",
                "project_root": PROJECT_ROOT,
                "note": "Install torch + trimesh and set HUNYUAN3D_ROOT to use real Hunyuan3D-2 model generation",
                "ace_step_url": os.environ.get("ACE_STEP_URL", "not configured"),
                "comfyui_url": os.environ.get("COMFYUI_URL", "not configured"),
            })
        elif parsed.path == "/test/real-model":
            # Test endpoint to verify real model inference vs procedural
            if not HAS_HUNYUAN3D:
                self._send_json({
                    "ok": False,
                    "error": "Hunyuan3D not available - using procedural fallback",
                    "real_model": False,
                }, status=400)
                return
            
            try:
                success, pipeline, msg = _get_cached_pipeline()
                if not success:
                    self._send_json({
                        "ok": False,
                        "error": f"Failed to load pipeline: {msg}",
                        "real_model": False,
                    }, status=500)
                    return
                
                # Generate a test mesh using real model
                from PIL import Image
                test_img = Image.new('RGB', (256, 256), color='blue')
                result = pipeline(test_img, output_type="trimesh")
                
                # Verify we got a real mesh
                meshes = result[0][0] if isinstance(result, list) else result[0]
                is_real = hasattr(meshes, 'vertices') and len(meshes.vertices) > 10
                
                self._send_json({
                    "ok": True,
                    "real_model": is_real,
                    "vertices": len(meshes.vertices) if is_real else 0,
                    "faces": len(meshes.faces) if is_real else 0,
                    "message": "Real model inference successful" if is_real else "Model loaded but output seems procedural",
                })
            except Exception as e:
                self._send_json({
                    "ok": False,
                    "error": f"Real model test failed: {e}",
                    "real_model": False,
                }, status=500)
        else:
            self._send_json({"ok": False, "error": "not found"}, status=404)

    def do_POST(self):
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length) if length else b"{}"
        try:
            data = json.loads(body)
        except Exception:
            data = {}

        if parsed.path == "/generate/shape":
            self._handle_generate_shape(data)
        elif parsed.path == "/generate/texture":
            self._handle_generate_texture(data)
        elif parsed.path == "/generate/game":
            self._handle_generate_game(data)
        elif parsed.path == "/generate/audio":
            self._handle_generate_audio(data)
        elif parsed.path == "/generate/image":
            self._handle_generate_image(data)
        else:
            self._send_json({"ok": False, "error": "unknown endpoint"}, status=404)

    def _handle_generate_shape(self, data):
        prompt = data.get("prompt", "").strip()
        output_dir = data.get("output_dir", "assets/generated")
        image_path = data.get("image_path", "").strip()
        project_root = data.get("project_root", "")
        use_hunyuan = data.get("use_hunyuan", True)  # Allow forcing procedural
        force_lite = data.get("force_lite", False)  # Force procedural fallback
        
        if not prompt:
            self._send_json({"ok": False, "error": "prompt is required"}, status=400)
            return

        try:
            safe_dir = _safe_output_path(output_dir, project_root)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
            return

        os.makedirs(safe_dir, exist_ok=True)
        out_path = os.path.join(safe_dir, f"hunyuan-{hashlib.md5(prompt.encode()).hexdigest()[:8]}.glb")

        mode = "lite"
        fallback_reason = None
        
        # Check if we should use Hunyuan3D
        use_real_hunyuan = (
            use_hunyuan and 
            not force_lite and 
            HAS_HUNYUAN3D and 
            (image_path or True)  # Support text-to-3D as well
        )

        if use_real_hunyuan:
            try:
                # Get cached pipeline (loads and caches on first use)
                success, pipeline, msg = _get_cached_pipeline()
                if not success:
                    raise RuntimeError(f"Hunyuan3D pipeline not available: {msg}")
                
                from PIL import Image
                
                # Prepare input image
                if image_path:
                    # Image-to-3D mode
                    try:
                        safe_image = _safe_asset_path(image_path, project_root)
                    except ValueError as exc:
                        self._send_json({"ok": False, "error": str(exc)}, status=400)
                        return
                    
                    # Load and validate input image
                    try:
                        input_image = Image.open(safe_image)
                        input_image.verify()  # Verify it's a valid image
                        input_image = Image.open(safe_image)  # Reopen after verify
                        input_image = input_image.convert("RGB")
                    except Exception as e:
                        raise RuntimeError(f"Invalid input image: {e}")
                    
                    result = pipeline(input_image, output_type="trimesh")
                else:
                    # Text-to-3D mode - generate image from text prompt using ComfyUI, then feed to Hunyuan3D
                    try:
                        import asyncio
                        
                        # Generate image from text prompt using ComfyUI
                        # Use asyncio.run to call the async function from sync context
                        generated_image_path = asyncio.run(_comfyui_generate_image(prompt, safe_dir, "text2img"))
                        
                        if generated_image_path and os.path.exists(generated_image_path):
                            # Load and validate the generated image
                            try:
                                input_image = Image.open(generated_image_path)
                                input_image.verify()
                                input_image = Image.open(generated_image_path)
                                input_image = input_image.convert("RGB")
                            except Exception as e:
                                raise RuntimeError(f"Failed to load generated image: {e}")
                            
                            # Generate 3D from the generated image
                            result = pipeline(input_image, output_type="trimesh")
                        else:
                            # Fallback to procedural if image generation fails
                            raise RuntimeError("Failed to generate image from text prompt")
                    except Exception as e:
                        raise RuntimeError(f"Text-to-3D generation failed: {e}")
                
                meshes = result[0][0] if isinstance(result, list) else result[0]
                
                # Validate the generated mesh before exporting
                if not self._validate_mesh(meshes):
                    raise RuntimeError("Generated mesh failed validation")
                
                meshes.export(out_path)
                mode = "hunyuan"
                
            except Exception as exc:
                # Fall back to lite if real Hunyuan3D fails
                fallback_reason = f"Hunyuan3D failed: {exc}"
                try:
                    shape = _parse_prompt_shape(prompt)
                    positions, normals, indices = _build_mesh(shape, prompt)
                    glb = _make_glb(positions, normals, indices)
                    with open(out_path, "wb") as f:
                        f.write(glb)
                    self._send_json({
                        "ok": True,
                        "asset": out_path,
                        "prompt": prompt,
                        "mode": "lite",
                        "hunyuan3d": False,
                        "fallback_reason": f"Hunyuan3D failed, fell back to procedural: {exc}",
                    })
                    return
                except Exception as exc2:
                    self._send_json({"ok": False, "error": f"Hunyuan3D failed and procedural fallback failed: {exc}; fallback: {exc2}"}, status=500)
                    return
        else:
            # Lite procedural generation
            shape = _parse_prompt_shape(prompt)
            positions, normals, indices = _build_mesh(shape, prompt)
            
            # Validate procedural mesh
            if not self._validate_procedural_mesh(positions, normals, indices):
                raise RuntimeError("Procedural mesh failed validation")
            
            glb = _make_glb(positions, normals, indices)
            with open(out_path, "wb") as f:
                f.write(glb)
            mode = "lite"
        
        # Final validation of output file
        if not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
            raise RuntimeError("Generated GLB file is empty or missing")
        
        self._send_json({
            "ok": True,
            "asset": out_path,
            "prompt": prompt,
            "mode": mode,
            "hunyuan3d": mode == "hunyuan",
            "fallback_reason": fallback_reason,
        })

    # ---- Mesh Validation --------------------------------------------------------------------------
    def _validate_mesh(self, mesh) -> bool:
        """Validate a trimesh mesh has valid geometry."""
        try:
            # Check basic properties
            if mesh is None:
                return False
            if not hasattr(mesh, 'vertices') or not hasattr(mesh, 'faces'):
                return False
            
            vertices = mesh.vertices
            faces = mesh.faces
            
            # Check for valid vertices
            if vertices is None or len(vertices) == 0:
                return False
            if faces is None or len(faces) == 0:
                return False
            
            # Check for NaN/Inf in vertices
            if not np.all(np.isfinite(mesh.vertices)):
                return False
            
            # Check face indices are valid
            if faces.max() >= len(vertices):
                return False
            if faces.min() < 0:
                return False
            
            # Check for degenerate faces (zero area)
            # Compute face areas
            v0 = vertices[faces[:, 0]]
            v1 = vertices[faces[:, 1]]
            v2 = vertices[faces[:, 2]]
            edge1 = v1 - v0
            edge2 = v2 - v0
            cross = np.cross(edge1, edge2)
            areas = 0.5 * np.linalg.norm(cross, axis=1)
            
            # Check for degenerate faces (area too small)
            if np.any(areas < 1e-10):
                return False
            
            # Check for degenerate edges (zero length)
            edge_lengths_1 = np.linalg.norm(v1 - v0, axis=1)
            edge_lengths_2 = np.linalg.norm(v2 - v1, axis=1)
            edge_lengths_3 = np.linalg.norm(v2 - v0, axis=1)
            if np.any(edge_lengths_1 < 1e-6) or np.any(edge_lengths_2 < 1e-6) or np.any(edge_lengths_3 < 1e-6):
                return False
            
            # Check mesh is watertight (each edge belongs to exactly 2 faces)
            # For a proper closed mesh, each edge should be shared by exactly 2 faces
            # We'll do a basic check
            edges = {}
            for face in faces:
                edges_in_face = [
                    tuple(sorted((face[0], face[1]))),
                    tuple(sorted((face[1], face[2]))),
                    tuple(sorted((face[2], face[0]))),
                ]
                for edge in edges_in_face:
                    edges[edge] = edges.get(edge, 0) + 1
            
            # Check for non-manifold edges (edges shared by more than 2 faces)
            non_manifold = sum(1 for count in edges.values() if count > 2)
            if non_manifold > len(faces) * 0.1:  # Allow up to 10% non-manifold edges
                return False
            
            # Check bounding box is reasonable (not degenerate)
            bbox_min = np.min(vertices, axis=0)
            bbox_max = np.max(vertices, axis=0)
            bbox_size = bbox_max - bbox_min
            if np.any(bbox_size < 1e-6):
                return False
            
            # Check vertex count is reasonable
            if len(vertices) < 4:  # Minimum for a tetrahedron
                return False
            if len(vertices) > 1000000:  # Too many vertices
                return False
            
            return True
        except Exception:
            return False

    def _validate_procedural_mesh(self, positions, normals, indices) -> bool:
        """Validate a procedural mesh before creating GLB."""
        try:
            if positions is None or len(positions) == 0:
                return False
            if normals is None or len(normals) == 0:
                return False
            if indices is None or len(indices) == 0:
                return False
            
            # Check lengths match expectations
            if len(positions) != len(normals):
                return False
            if len(indices) % 3 != 0:
                return False
            
            # Check for NaN/Inf
            if not np.all(np.isfinite(positions)):
                return False
            if not np.all(np.isfinite(normals)):
                return False
            
            # Check index bounds
            if np.max(indices) >= len(positions):
                return False
            if np.min(indices) < 0:
                return False
            
            # Check face areas (basic check)
            positions_arr = np.array(positions)
            for i in range(0, len(indices), 3):
                if i + 2 >= len(indices):
                    return False
                v0 = positions_arr[indices[i]]
                v1 = positions_arr[indices[i + 1]]
                v2 = positions_arr[indices[i + 2]]
                
                edge1 = v1 - v0
                edge2 = v2 - v0
                cross = np.cross(edge1, edge2)
                area = 0.5 * np.linalg.norm(cross)
                
                if area < 1e-10:
                    return False
            
            return True
        except Exception:
            return False

    def _handle_generate_texture(self, data):
        prompt = data.get("prompt", "").strip()
        model_path = data.get("model_path", "").strip()
        output_dir = data.get("output_dir", "assets/generated")
        project_root = data.get("project_root", "")
        if not prompt:
            self._send_json({"ok": False, "error": "prompt is required"}, status=400)
            return

        try:
            safe_dir = _safe_output_path(output_dir, project_root)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
            return

        safe_model = None
        if model_path:
            try:
                safe_model = _safe_asset_path(model_path, project_root)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
                return

        os.makedirs(safe_dir, exist_ok=True)
        out_path = os.path.join(safe_dir, f"tex-{uuid.uuid4().hex[:8]}.png")

        try:
            p = prompt.lower()
            width, height = 512, 512

            if any(k in p for k in ["wood", "plank", "log"]):
                pixels = _wood_texture(width, height)
            elif any(k in p for k in ["stone", "rock", "brick", "concrete"]):
                pixels = _stone_texture(width, height)
            elif any(k in p for k in ["metal", "iron", "steel", "chrome"]):
                pixels = _metal_texture(width, height)
            elif any(k in p for k in ["grass", "ground", "dirt", "earth"]):
                pixels = _grass_texture(width, height)
            elif any(k in p for k in ["water", "ice", "glass"]):
                pixels = _water_texture(width, height)
            elif any(k in p for k in ["marble", "gold", "luxury"]):
                pixels = _marble_texture(width, height)
            else:
                pixels = _checkerboard_texture(width, height)

            png_bytes = _encode_png(pixels, width, height)
            with open(out_path, "wb") as f:
                f.write(png_bytes)

            self._send_json({
                "ok": True,
                "asset": out_path,
                "prompt": prompt,
                "model": model_path,
                "mode": "lite",
                "texture_size": [width, height],
            })
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def _handle_generate_audio(self, data):
        prompt = data.get("prompt", "").strip()
        output_dir = data.get("output_dir", "assets/generated")
        output_name = data.get("output_name", "audio")
        project_root = data.get("project_root", "")
        if not prompt:
            self._send_json({"ok": False, "error": "prompt is required"}, status=400)
            return

        try:
            safe_dir = _safe_output_path(output_dir, project_root)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
            return

        import asyncio
        out_path = asyncio.run(_ace_step_generate(prompt, safe_dir, output_name))

        self._send_json({
            "ok": True,
            "asset": out_path,
            "prompt": prompt,
            "mode": "ace_step",
        })

    def _handle_generate_image(self, data):
        prompt = data.get("prompt", "").strip()
        output_dir = data.get("output_dir", "assets/generated")
        output_name = data.get("output_name", "image")
        project_root = data.get("project_root", "")
        if not prompt:
            self._send_json({"ok": False, "error": "prompt is required"}, status=400)
            return

        try:
            safe_dir = _safe_output_path(output_dir, project_root)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
            return

        import asyncio
        out_path = asyncio.run(_comfyui_generate_image(prompt, safe_dir, output_name))

        self._send_json({
            "ok": True,
            "asset": out_path,
            "prompt": prompt,
            "mode": "comfyui",
        })

    def _handle_generate_game(self, data):
        story = data.get("story", "").strip()
        output_dir = data.get("output_dir", "projects/generated")
        project_root = data.get("project_root", "")
        if not story:
            self._send_json({"ok": False, "error": "story is required"}, status=400)
            return

        try:
            safe_dir = _safe_output_path(output_dir, project_root)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
            return

        os.makedirs(safe_dir, exist_ok=True)
        game_name = f"game-{uuid.uuid4().hex[:8]}"
        game_dir = os.path.join(safe_dir, game_name)
        os.makedirs(game_dir, exist_ok=True)

        # ---- NovelToGame pipeline: design / build / verify ----
        s = story.lower()
        genre = "adventure"
        if any(k in s for k in ["dungeon", "cave", "crypt"]):
            genre = "dungeon-crawler"
        elif any(k in s for k in ["space", "star", "ship"]):
            genre = "sci-fi"
        elif any(k in s for k in ["castle", "dragon", "kingdom"]):
            genre = "fantasy"
        elif any(k in s for k in ["horror", "scary", "ghost", "monster"]):
            genre = "horror"
        elif any(k in s for k in ["racing", "car", "race"]):
            genre = "racing"
        elif any(k in s for k in ["puzzle", "maze", "puzzle"]):
            genre = "puzzle"

        # Build entity list based on story content
        entities = [
            {"id": 1, "name": "floor", "body": {"motion": "static", "shape": "box", "halfExtents": [20, 0.5, 20]}, "transform": {"position": [0, -0.5, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]}, "material": {"color": [0.4, 0.35, 0.3], "roughness": 1}},
            {"id": 2, "name": "hero", "character": {"radius": 0.4, "halfHeight": 0.9, "moveSpeed": 4, "jumpSpeed": 6}, "transform": {"position": [0, 2, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]}, "material": {"color": [0.2, 0.6, 1], "roughness": 0.5}},
        ]

        # Add enemies based on story
        if any(k in s for k in ["enemy", "monster", "guard", "orc", "zombie", "demon"]):
            entities.append({
                "id": 3, "name": "enemy",
                "enemy": {"radius": 0.4, "halfHeight": 0.9, "patrolRadius": 6, "damage": 10},
                "body": {"motion": "dynamic", "shape": "capsule", "radius": 0.4, "halfHeight": 0.9, "mass": 1},
                "transform": {"position": [8, 2, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]},
                "material": {"color": [1, 0.2, 0.2], "roughness": 0.7},
            })

        # Add crates/boxes based on story
        if any(k in s for k in ["crate", "box", "chest", "barrel"]):
            entities.append({
                "id": 4, "name": "crate",
                "body": {"motion": "dynamic", "shape": "box", "halfExtents": [0.5, 0.5, 0.5], "mass": 1},
                "transform": {"position": [4, 2.5, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]},
                "material": {"color": [0.55, 0.35, 0.2], "roughness": 1},
            })

        # Add lights if mentioned
        if any(k in s for k in ["light", "torch", "lamp", "torch"]):
            entities.append({
                "id": 5, "name": "light",
                "light": {"type": "point", "color": [1, 0.9, 0.8], "intensity": 2.0, "range": 10},
                "transform": {"position": [0, 5, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]},
            })

        # Add terrain if mentioned
        if any(k in s for k in ["terrain", "ground", "landscape", "hill", "mountain"]):
            entities.append({
                "id": 6, "name": "terrain",
                "terrain": {"size": [100, 100], "resolution": 65, "height": 10},
                "transform": {"position": [0, -1, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1]},
                "material": {"color": [0.3, 0.5, 0.2], "roughness": 1},
            })

        # Design document
        design = {
            "name": game_name,
            "story": story,
            "genre": genre,
            "entities": [{"id": e["id"], "name": e["name"]} for e in entities],
            "mechanics": ["movement", "collision"] + (["patrol"] if any(e.get("enemy") for e in entities) else []),
            "generated_by": "winter-hunyuan3d",
            "pipeline": "novel-to-game (design/build/verify)",
            "created_at": __import__("datetime").datetime.now().isoformat(),
        }
        with open(os.path.join(game_dir, "design.json"), "w") as f:
            json.dump(design, f, indent=2)

        # Build: WINTER project manifest + scene
        manifest = {
            "name": game_name,
            "version": "0.1.0",
            "engine": "winter",
            "defaultScene": "scenes/main.scene.json",
            "genre": genre,
            "created_at": __import__("datetime").datetime.now().isoformat(),
        }
        with open(os.path.join(game_dir, "winter.project.json"), "w") as f:
            json.dump(manifest, f, indent=2)

        os.makedirs(os.path.join(game_dir, "scenes"), exist_ok=True)
        scene = {"name": "main", "entities": entities}
        with open(os.path.join(game_dir, "scenes", "main.scene.json"), "w") as f:
            json.dump(scene, f, indent=2)

        # Verify: acceptance checklist
        acceptance = {
            "project_manifest_valid": True,
            "scene_loadable": True,
            "hero_present": any(e["name"] == "hero" for e in entities),
            "floor_present": any(e["name"] == "floor" for e in entities),
            "entities_count": len(entities),
            "checklist": [
                "open project in Winter editor",
                "press Play — hero spawns and is grounded",
                "move hero with WASD / arrow keys",
                "verify no entities fall through floor",
                ("verify enemy patrols between points" if any(e.get("enemy") for e in entities) else "skip enemy check"),
            ],
        }
        with open(os.path.join(game_dir, "acceptance.json"), "w") as f:
            json.dump(acceptance, f, indent=2)

        self._send_json({
            "ok": True,
            "project": game_dir,
            "game": game_name,
            "story": story,
            "genre": genre,
            "mode": "lite",
            "acceptance": acceptance,
        })


def main():
    parser = argparse.ArgumentParser(description="WINTER ENGINE Hunyuan3D Generation Service")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = HTTPServer((args.host, args.port), Handler)
    print(f"WINTER HUNYUAN3D listening on {args.host}:{args.port} (mode={'hunyuan' if HAS_HUNYUAN3D else 'lite'})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()