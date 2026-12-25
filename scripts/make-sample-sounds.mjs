#!/usr/bin/env node
// Generates procedural WAV sounds for the WINTER ENGINE sample game.
// Run: node scripts/make-sample-sounds.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const out = join(process.cwd(), "examples", "winter-sample", "assets");
mkdirSync(out, { recursive: true });

const rate = 44100;
function wav(samples) {
  // samples: Float32Array in [-1,1], mono
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    let s = Math.max(-1, Math.min(1, samples[i]));
    s = s < 0 ? s * 32768 : s * 32767;
    pcm.writeInt16LE(Math.round(s), i * 2);
  }
  const data = pcm;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
function tSeconds(sec) { return Math.round(rate * sec); }
function env(t, d) { // attack/decay envelope 0..1
  const a = 0.01, r = Math.min(d * 0.6, 0.3);
  if (t < a) return t / a;
  if (t > d - r) return (d - t) / r;
  return 1;
}
function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

// footstep: low thump + noise tick
{
  const d = 0.18; const n = tSeconds(d);
  const s = new Float32Array(n);
  const rnd = noise(7);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const thump = Math.sin(t * 90 * Math.PI) * Math.exp(-t * 22);
    const tick = rnd() * Math.exp(-t * 60);
    s[i] = (thump * 0.9 + tick * 0.35) * env(t, d);
  }
  writeFileSync(join(out, "footstep.wav"), wav(s));
}
// footstep_stone: crisper
{
  const d = 0.14; const n = tSeconds(d);
  const s = new Float32Array(n);
  const rnd = noise(11);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    s[i] = (rnd() * Math.exp(-t * 80) * 0.6 + Math.sin(t * 150 * Math.PI) * Math.exp(-t * 30) * 0.4) * env(t, d);
  }
  writeFileSync(join(out, "footstep_stone.wav"), wav(s));
}
// jump: upward sweep
{
  const d = 0.3; const n = tSeconds(d);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = 180 + (t / d) * 700;
    s[i] = Math.sin(2 * Math.PI * f * t) * 0.5 * env(t, d);
  }
  writeFileSync(join(out, "jump.wav"), wav(s));
}
// land: thump
{
  const d = 0.2; const n = tSeconds(d);
  const s = new Float32Array(n);
  const rnd = noise(3);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    s[i] = (Math.sin(t * 60 * Math.PI) * 0.8 + rnd() * 0.25) * Math.exp(-t * 25) * env(t, d);
  }
  writeFileSync(join(out, "land.wav"), wav(s));
}
// hit: noise burst
{
  const d = 0.12; const n = tSeconds(d);
  const s = new Float32Array(n);
  const rnd = noise(5);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    s[i] = rnd() * Math.exp(-t * 70) * 0.7;
  }
  writeFileSync(join(out, "hit.wav"), wav(s));
}
// death: descending low tone
{
  const d = 1.2; const n = tSeconds(d);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = 140 * Math.pow(0.5, t / d);
    s[i] = Math.sin(2 * Math.PI * f * t) * 0.5 * env(t, d);
  }
  writeFileSync(join(out, "death.wav"), wav(s));
}
// background ambient loop (looped)
{
  const d = 4.0; const n = tSeconds(d);
  const s = new Float32Array(n);
  const rnd = noise(9);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const drone = Math.sin(2 * Math.PI * 55 * t) * 0.12 + Math.sin(2 * Math.PI * 82 * t) * 0.08;
    const breeze = (rnd() * 2 - 1) * 0.03;
    s[i] = (drone + breeze) * 0.5;
  }
  writeFileSync(join(out, "ambient.wav"), wav(s));
}

console.log("sample sounds written to", out);
