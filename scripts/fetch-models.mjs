#!/usr/bin/env node
/**
 * Download the 4 curated ONNX interpolation models into public/models/
 * so local dev and self-hosted builds work 100% offline.
 *
 * Override mirror with: MODELS_BASE_URL=https://your-host/models npm run fetch:models
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "public/models");
const baseUrl = (process.env.MODELS_BASE_URL || "https://dropstitch-app.edgeone.dev/models").replace(
  /\/+$/,
  "",
);

const MODELS = [
  "rife426.onnx",
  "rife425.onnx",
  "amt-s.onnx",
  "rife422lite.onnx",
];

mkdirSync(outDir, { recursive: true });

for (const file of MODELS) {
  const dst = resolve(outDir, file);
  if (existsSync(dst) && statSync(dst).size > 1_000_000) {
    const mb = (statSync(dst).size / 1e6).toFixed(1);
    console.log(`[fetch:models] skip ${file} (already present, ${mb} MB)`);
    continue;
  }

  const url = `${baseUrl}/${file}`;
  console.log(`[fetch:models] downloading ${url} ...`);
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  }
  const tmp = `${dst}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  renameSync(tmp, dst);
  const mb = (statSync(dst).size / 1e6).toFixed(1);
  console.log(`[fetch:models] saved public/models/${file} (${mb} MB)`);
}

console.log("[fetch:models] done.");
