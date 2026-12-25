// Live checks for the AI services against real models. Run these on a machine that has the models
// and a GPU (see docs/AI_SERVICES.md). Each test is skipped unless its service address is set:
//   WINTER_CHATTERBOX_URL  speech
//   WINTER_ACESTEP_URL     music
//   WINTER_TRELLIS_URL     image to 3D (also needs WINTER_TEST_IMAGE: a PNG or JPEG path)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSpeech, generateMusic, generateModel3D } from "../src/generation/index.js";

async function project(files = {}) {
  const root = await mkdtemp(join(tmpdir(), "winter-live-"));
  for (const [rel, bytes] of Object.entries(files)) {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), bytes);
  }
  return root;
}

test("live speech: Chatterbox returns a WAV file", { skip: !process.env.WINTER_CHATTERBOX_URL }, async () => {
  const root = await project();
  const out = await generateSpeech(root, { text: "This is a live check from WINTER." });
  const wav = await readFile(join(root, out.path));
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.ok(wav.byteLength > 10000, "contains a few seconds of audio");
});

test("live music: ACE-Step returns an audio file", { skip: !process.env.WINTER_ACESTEP_URL }, async () => {
  const root = await project();
  const out = await generateMusic(root, { prompt: "short calm piano", duration: 10, format: "mp3" });
  const bytes = await readFile(join(root, out.path));
  assert.ok(bytes.byteLength > 1000, "returned audio bytes");
});

test("live 3D: TRELLIS.2 returns a GLB file", { skip: !process.env.WINTER_TRELLIS_URL || !process.env.WINTER_TEST_IMAGE }, async () => {
  const { readFile: rf } = await import("node:fs/promises");
  const image = await rf(process.env.WINTER_TEST_IMAGE);
  const root = await project({ "assets/input.png": image });
  const out = await generateModel3D(root, { image: "assets/input.png", seed: 42 });
  const glb = await readFile(join(root, out.path));
  assert.equal(glb.subarray(0, 4).toString("ascii"), "glTF");
});
