# AI Generation Service

WINTER ENGINE AI generation service for 3D model creation from text and images.

## Overview

This service provides AI-powered 3D asset generation for the Winter Engine editor, integrated as a core working feature (not a plugin). It uses:

- **Hunyuan3D-2** (Tencent) - text-to-3D and image-to-3D model generation
- **NovelToGame** agent pipeline - story-to-game creation
- **Ragdoll Studio** concepts - AI creative studio features

## Architecture

```
Editor (app.js) → Electron IPC → ai.cjs (backend) → Python service → Hunyuan3D-2 models
                      ↓
              AI tools in TOOLS list (read_project_file, write_project_file, etc.)
```

## Running

```bash
# Install Python dependencies
pip install -r requirements.txt

# Start the service
python worker.py --port 8765
```

The service listens on HTTP and provides:
- `POST /generate/shape` - Generate a 3D shape from text prompt
- `POST /generate/texture` - Generate a texture for a 3D model
- `POST /generate/game` - Create a game from a story/novel description
- `GET /health` - Health check

## Integration

Generated models are saved to the project's `assets/` folder and automatically appear in the Assets Browser. Generated game code is written to the project folder.
