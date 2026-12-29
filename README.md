# Dropstitch

**Fix stuttering AI video and compare renders in one wipe — 100% locally in your browser.**

[![Live App](https://img.shields.io/badge/Live_App-dropstitch--app.edgeone.dev-111214?style=flat-square)](https://dropstitch-app.edgeone.dev)
[![CI](https://github.com/abegtin/dropstitch/actions/workflows/ci.yml/badge.svg)](https://github.com/abegtin/dropstitch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-555961?style=flat-square)](LICENSE)

![Dropstitch Preview](public/og.jpg)

Dropstitch automatically detects **frozen holds**, **skipped/dropped frames**, and **rhythmic AI micro-stutters** (mod-4 / mod-5 cadence pulsation common in generative video models), then rebuilds **only the broken frames** on your own GPU via WebGPU / WASM — leaving every clean frame untouched. No sign-up, no uploads, no backend.

**Try it live:** [https://dropstitch-app.edgeone.dev](https://dropstitch-app.edgeone.dev)

---

## Features

### Turnkey Auto Mode & Surgical Studio Mode
- **Auto Mode (1-click repair):** Drop a clip to get an instant diagnosis, clickable red hitch markers on the scrub bar, three quality presets (`Best quality`, `Fast preview`, `Complex textures`), Before / Wipe / After inspection, and direct MP4 + `0.5×` review wipe exports.
- **Studio Mode (frame-accurate VFX desk):** Interactive Motion Scope (`MAD` / `Local Z`), synced filmstrip, manual frame marking (`M` / `A` / `⌫`) with 50-step Undo/Redo, hard scene-cut protection, Render Takes (`Take A` vs `Take B`), NLE marker exports (**DaVinci Resolve CSV**, **CMX 3600 EDL**, **Premiere/FCP XML**), and `.dropstitch.json` project save/load.

### Standalone A/B Compare Workspace
- Drop any two local MP4, HEVC, ProRes (`.mov`), or WebM files to compare directly from disk with zero re-encoding.
- Supports **Vertical/Horizontal Wipe (`W`/`V`)**, **1-Decoder Flip (`F`/`B`)**, **Side-by-Side (`S`)**, **50% Onion Skin (`O`)**, **Auto-Blink**, **Amplified Diff Heatmap (`D`, 2×–16×)**, **RGB/Luma Pixel Loupe (`P`)**, **In–Out Loop (`[`/`]`)**, **1×–4× Zoom**, and **`±30f` frame offset sync**.

### Detection & Repair Engine
- **2-level coarse-to-fine pyramid optical flow** + hybrid luma MAD for accurate single- and multi-frame drop estimation (including fast camera pans).
- **Anti-aliased multi-step luma downscaling** to prevent high-frequency texture aliasing during browser Canvas2D decode.
- **Duration-locked cadence smoothing** for rhythmic AI stutters without breaking clip length or audio sync.
- **Hard scene-cut guard** (histogram + NCC) so edits are never morphed across cuts.
- **Post-repair warp gate** + Document Picture-in-Picture background progress monitor.

### Curated Local Models

| Model | Role | Size | Runtime |
| --- | --- | ---: | --- |
| **RIFE 4.26** | Default all-rounder — sharpest on textures, vehicles, architecture | 22.9 MB | WebGPU / WASM |
| **RIFE 4.25** | Slightly softer natural transitions for faces & gradients | 22.7 MB | WebGPU / WASM |
| **AMT-S** | Large human motion, hands, grass & complex occlusions | 12.3 MB | WebGPU / WASM |
| **RIFE 4.22 Lite** | Fast preview for long clips or CPU-only laptops | 19.6 MB | WebGPU / WASM |
| **DIS Optical Flow** | Instant fallback with zero model download | 0 MB | JS / Worker |

---

## Quick Start

Requires **Node.js 20+**.

```bash
git clone https://github.com/abegtin/dropstitch.git
cd dropstitch
npm install              # also syncs onnxruntime-web WASM assets into public/ort/
npm run fetch:models     # downloads the 4 ONNX models (~75 MB) into public/models/
npm run dev              # starts dev server with COOP/COEP headers at http://127.0.0.1:8790
```

> **Note:** Large `.onnx` weights and generated `public/ort/` WASM runtimes are intentionally gitignored so the repository stays fast to clone. `npm install` restores `public/ort/` automatically, and `npm run fetch:models` downloads the 4 ONNX weights (override source with `MODELS_BASE_URL=...`).

---

## Scripts & Testing

```bash
npm run typecheck        # TypeScript strict check (tsc --noEmit)
npm test                 # Run unit & studio feature test suite (Vitest)
npm run build            # Standard static production build -> dist/
npm run build:edge       # Edge-optimized build (keeps every file < 25 MB, CDN WASM)
npm run preview          # Serve dist/ locally with COOP/COEP headers on :8790
npm run verify:suite     # Optional ffmpeg golden stress-test verifier (expects ../test-clips/)
```

---

## Self-Hosting & Deployment

Dropstitch is a **100% static client-side app**. Multi-threaded WebAssembly (`SharedArrayBuffer`) requires two response headers on your host:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

Pre-configured header manifests are already included for:
- **Tencent EdgeOne Pages:** [`edgeone.json`](edgeone.json) (`npm run deploy:edgeone`)
- **Cloudflare Pages / Netlify:** [`public/_headers`](public/_headers)
- **Vercel:** [`vercel.json`](vercel.json)

To serve the ONNX weights from an external bucket/CDN (Cloudflare R2, S3, Hugging Face, etc.) instead of bundling them into `dist/models/`:

```bash
VITE_MODELS_BASE_URL="https://your-cdn.example.com/models" npm run build
```

---

## Architecture & Design System

- **Stack:** React 19, TypeScript, Tailwind CSS v4, Vite 8, `onnxruntime-web`, `mediabunny` + `@mediabunny/prores`, Lucide icons, self-hosted `Public Sans`.
- **Design System:** See [`DESIGN.md`](DESIGN.md) for tokens, dual-theme Silver Light / Obsidian Dark rules, contrast floors, and component invariants.
- **Core Modules:** `src/lib/dropstitch/` contains frame extraction (`extract.ts`), pyramid flow & luma scoring (`luma.ts`), freeze/drop detection (`detect.ts`), cadence cells (`cadence.ts`), neural/DIS inference (`rife.ts`, `engine.ts`), QA diagnostics (`qa.ts`), NLE exporters (`nle-export.ts`), and MP4/ZIP encoding.

---

## Privacy & Licenses

- **100% local execution:** Video frames never leave the user's browser; models are cached locally in the browser Cache API.
- **Source code:** Released under the [MIT License](LICENSE).
- **Third-party model weights:** Downloaded ONNX weights (`RIFE`, `AMT-S`) and runtime libraries (`onnxruntime-web`, `mediabunny`) remain subject to their respective upstream licenses.

---

Created by **Andrey Begtin** — [X (@begtinOji)](https://x.com/begtinOji) · [Telegram](https://t.me/begtinoji)
