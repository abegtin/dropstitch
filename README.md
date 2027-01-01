<div align="center">

<a href="https://dropstitch-app.edgeone.dev">
  <img src="docs/banner.jpg" alt="Dropstitch — Local AI video repair" width="100%" />
</a>

<br /><br />

**Fix stuttering AI video and compare renders in one wipe — 100% locally in your browser.**

[![Try Live App](https://img.shields.io/badge/Try_Live_App-dropstitch--app.edgeone.dev-111214?style=for-the-badge)](https://dropstitch-app.edgeone.dev)
[![CI](https://img.shields.io/github/actions/workflow/status/abegtin/dropstitch/ci.yml?branch=main&style=for-the-badge&label=CI)](https://github.com/abegtin/dropstitch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-555961?style=for-the-badge)](LICENSE)

<p>
  <strong>Free &amp; open source</strong> · <strong>No sign-up</strong> · <strong>WebGPU / WASM on your machine</strong> · <strong>Files never leave your device</strong>
</p>

<p>
  <a href="#why-dropstitch">Why Dropstitch</a> ·
  <a href="#what-it-fixes">What it fixes</a> ·
  <a href="#workspace-tour">Workspace tour</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#models">Models</a> ·
  <a href="#project-map">Project map</a> ·
  <a href="#self-hosting">Self-hosting</a>
</p>

</div>

---

<div align="center">
  <a href="https://dropstitch-app.edgeone.dev">
    <img src="docs/demo-wipe.webp" alt="Dropstitch 24fps Before and After RIFE 4.26 Wipe — AI stutter, Freeze hold, Dropped frame" width="720" />
  </a>
  <br />
  <sub><strong>Native 24 fps (1×)</strong> &nbsp;·&nbsp; <strong>AI stutter · Freeze hold · Dropped frame</strong> &nbsp;·&nbsp; <strong>Right:</strong> rebuilt locally with <strong>RIFE 4.26</strong> &nbsp;·&nbsp; <a href="https://dropstitch-app.edgeone.dev">Drag the live wipe →</a></sub>
</div>

---

## Why Dropstitch?

Standard FPS boosters and NLE retiming tools apply interpolation **across the entire clip** - which solves a different problem (changing frame rate or slow-motion) and often hurts stuttering AI shots:

| | FPS boosters (`24 → 60 fps`) | Topaz / NLE & CapCut Optical Flow | **Dropstitch (surgical repair)** |
| :--- | :--- | :--- | :--- |
| **Clean frames** | Interpolates across the whole clip (soap-opera look, texture wobble) | Global pass unless you manually slice around each glitch | **Zero AI pass on clean frames** - rebuilds only the broken transitions |
| **Dropped frames** | Splits every gap evenly - a `2×` skip still jumps `2×` faster | Topaz skips drops; NLEs need manual frame-by-frame patching | **Auto-detects skips** and rebuilds only the missing motion |
| **Freezes & AI stutter** | Stretches freezes unless deduped; misses rhythmic AI stutter | Replaces exact duplicates, but misses noisy holds & mod-4/5 stutter | **Fixes stuck holds & mod-4/5 AI pulsation** in place |
| **Frame rate & audio** | Forces `48/60 fps` - breaks native `24p` feel | Inserting frames shifts edit timing & audio sync | **Keeps native 24/25/30 fps** with duration- & audio-locked modes |
| **Cost & privacy** | Cloud upload & credits (or desktop app) for a full-clip render | Paid subscription / Pro paywall, or manual timeline slicing | **Free, open-source, 100% local in browser** (no sign-up, zero uploads) |

---

## What it fixes

AI video generators (Seedance, Wan, Kling, Runway, Veo) and screen captures often ship with subtle temporal breaks. Dropstitch finds them automatically and repairs **only the broken transitions**:

| Problem | What you see | How Dropstitch fixes it |
| --- | --- | --- |
| **Frozen holds** | 1–12 stuck duplicate frames mid-shot | Rebuilds missing motion inside the hold while keeping clip duration & audio locked |
| **Skipped / dropped frames** | Sudden forward jump (1f or multi-frame gap) | Detects single & double skips via 2-level pyramid optical flow and interpolates the gap |
| **AI micro-stutters** | Rhythmic mod-4 / mod-5 cadence pulsation | Duration-locked cadence smoothing that evens out motion without touching clean frames |
| **A/B render comparison** | Need to check two exports pixel-by-pixel | Standalone **Compare** desk with Wipe, Flip, Side-by-Side, Diff heatmap, Loupe & `±30f` sync |

> **Hard scene cuts are protected automatically** (histogram + NCC cut guard), so Dropstitch never morphs across editorial cuts.

---

## How it works in 10 seconds

1. **Drop any video** (`MP4`, `HEVC`, `ProRes .mov`, or `WebM`, up to `3600f`) anywhere on the window — or drop **2 videos at once** to jump straight into A/B Compare.
2. **Inspect & fix in 1 click:** Auto mode highlights every detected hitch on the scrubber (click any red marker to jump straight to that frame) and repairs locally on your GPU.
3. **Export cleanly:** Download the fixed MP4, a `0.5×` client-review Before/After wipe MP4, PNG/JPEG frame sequences, or **DaVinci Resolve CSV / CMX EDL / Premiere XML** markers.

---

## Workspace tour

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Auto Mode — 1-click turnkey repair</strong><br />
      <sub>Automatic triage, clickable red hitch markers, quality presets, and Before / Wipe / After playback.</sub>
      <br /><br />
      <img src="docs/auto-mode.jpg" alt="Dropstitch Auto Mode" />
    </td>
    <td width="50%" valign="top">
      <strong>Studio Mode — surgical VFX desk</strong><br />
      <sub>Motion Scope (MAD / Local Z), mod-5 cadence detection, manual marks with 50-step Undo, Render Takes, and NLE exports.</sub>
      <br /><br />
      <img src="docs/studio-mode.jpg" alt="Dropstitch Studio Mode" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Landing &amp; Interactive Wipe — Obsidian Dark</strong><br />
      <sub>Drop 1 video to repair or 2 videos at once to jump straight into A/B Compare.</sub>
      <br /><br />
      <img src="docs/hero-dark.jpg" alt="Dropstitch Obsidian Dark theme" />
    </td>
    <td width="50%" valign="top">
      <strong>Silver Light theme</strong><br />
      <sub>High-contrast daylight workspace with synchronized real RIFE 4.26 motion scope.</sub>
      <br /><br />
      <img src="docs/hero-light.jpg" alt="Dropstitch Silver Light theme" />
    </td>
  </tr>
</table>

---

## Models

All models run 100% locally via `onnxruntime-web` (WebGPU with automatic multi-threaded WASM fallback) and cache inside the browser Cache API after first load:

| Model | Best for | Size | Runtime |
| --- | --- | ---: | --- |
| **RIFE 4.26** *(default)* | Sharpest all-rounder — vehicles, architecture, foliage, fine detail | 22.9 MB | WebGPU / WASM |
| **RIFE 4.25** | Slightly softer transitions on faces, skin & gradients | 22.7 MB | WebGPU / WASM |
| **AMT-S** | Large human motion, hands, grass & complex occlusions | 12.3 MB | WebGPU / WASM |
| **RIFE 4.22 Lite** | Fast preview for long clips or CPU-only laptops | 19.6 MB | WebGPU / WASM |
| **DIS Optical Flow** | Instant zero-download fallback | 0 MB | JS / Worker |

---

## Quick start

Requires **Node.js 20+**.

```bash
git clone https://github.com/abegtin/dropstitch.git
cd dropstitch
npm install              # installs deps & syncs onnxruntime-web WASM into public/ort/
npm run fetch:models     # downloads the 4 ONNX models (~75 MB) into public/models/
npm run dev              # starts dev server with COOP/COEP headers at http://127.0.0.1:8790
```

### Scripts

```bash
npm run typecheck        # TypeScript strict check
npm test                 # Run unit & studio test suite (Vitest, 56 tests)
npm run build            # Static production build -> dist/
npm run build:edge       # Edge-optimized build (<25 MB/file limit, CDN WASM)
npm run preview          # Serve dist/ locally with COOP/COEP headers on :8790
```

---

## Project map

<details open>
  <summary><strong>Where everything lives in <code>src/</code></strong></summary>

```text
dropstitch/
├── DESIGN.md                        # Visual system tokens, Silver Light / Obsidian Dark rules & invariants
├── src/
│   ├── components/dropstitch/
│   │   ├── DropstitchApp.tsx        # Top-level shell, Repair/Compare & Auto/Studio state
│   │   ├── IdleView.tsx             # Fit-to-window landing stage
│   │   ├── HeroWipeDemo.tsx         # Real-video interactive 24fps A/B stutter demo canvas
│   │   ├── AutoRepairPanel.tsx      # 1-click Auto diagnosis & export rail
│   │   ├── SidebarPanels.tsx        # Studio Scan / Repair / Export inspector rail
│   │   ├── StageMonitor.tsx         # Aspect-locked video stage, Wipe/Side/Onion/Diff/Loupe & scrubber
│   │   ├── CompareWorkspace.tsx     # Standalone 2-file A/B comparison workspace
│   │   ├── ScoreGraph.tsx           # Interactive Motion Scope (MAD / Local Z)
│   │   └── Filmstrip.tsx            # Frame-accurate scrollable thumbnail strip
│   └── lib/dropstitch/
│       ├── extract.ts               # Hardware decode + anti-aliased multi-step luma pyramid
│       ├── luma.ts                  # 2-level coarse-to-fine pyramid block flow & MAD scoring
│       ├── detect.ts                # Freeze, single/multi-drop & hard scene-cut detection
│       ├── cadence.ts               # Duration-locked mod-4/5 stutter cell solver
│       ├── rife.ts / engine.ts      # WebGPU/WASM ONNX session manager & DIS fallback
│       ├── qa.ts                    # Clip auto-triage, diff heatmap & post-repair warp gate
│       ├── export-mp4.ts            # 1-pass WebCodecs/mediabunny H.264 MP4 + audio muxer
│       └── nle-export.ts            # DaVinci Resolve CSV, CMX 3600 EDL & Premiere/FCP XML
└── scripts/
    ├── sync-ort.mjs                 # Copies ORT WASM runtime on `npm install`
    ├── fetch-models.mjs             # Downloads the 4 curated ONNX models locally
    └── build-edge.mjs               # Verifies <25 MB single-file edge deploy bundle
```

</details>

<details>
  <summary><strong>Keyboard shortcuts</strong></summary>

| Keys | Action |
| --- | --- |
| `Space` | Play / Stop full clip (or active In–Out range) |
| `J` / `K` / `L` | Loop around mark (`±8f`) / Stop / Play (`L` again for `2×`) |
| `,` / `.` | Step back / forward 1 frame (`Shift` for 5 frames) |
| `[` / `]` / `X` | Set In / Set Out / Clear range |
| `W` / `V` / `S` / `O` / `D` / `B` | Split Wipe / V↔H Wipe / Side-by-Side / Onion / Diff / Flip A↔B |
| `P` / `⇧F` / `H` | RGB-Luma Pixel Loupe / Fullscreen / Focus mode |
| `M` / `A` / `⌫` | Toggle mark / Add mark / Remove selected mark |
| `⌘K` / `?` | Command Palette / Reference & Shortcuts |

</details>

---

## Self-hosting

<details>
  <summary><strong>COOP/COEP headers &amp; external model CDN</strong></summary>

Dropstitch is a **100% static site**. Multi-threaded WebAssembly (`SharedArrayBuffer`) requires two HTTP headers on your static host:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

Ready-to-use manifests are already included:
- **Tencent EdgeOne Pages:** [`edgeone.json`](edgeone.json) (`npm run deploy:edgeone`)
- **Cloudflare Pages / Netlify:** [`public/_headers`](public/_headers)
- **Vercel:** [`vercel.json`](vercel.json)

To host the 4 ONNX files on external storage (R2, S3, Hugging Face) instead of `dist/models/`:

```bash
VITE_MODELS_BASE_URL="https://your-cdn.example.com/models" npm run build
```

See [`.env.example`](.env.example) for all optional build-time environment variables.

</details>

---

## Transparency note

> [!NOTE]
> **Built with AI-assisted coding ("vibecoded").**
> Dropstitch was built by a filmmaker / VFX practitioner using AI coding agents to solve a real post-production headache — fixing stuttering AI video locally without paying for cloud renders or leaving the browser. Core detection, cadence smoothing, and export logic are verified with automated unit tests (`npm test`) and real-world renders, and everything runs 100% client-side with zero backend or telemetry. That said, sharp eyes are always welcome — if you spot an edge case, performance bottleneck, or cleaner architecture, issues and pull requests are gladly appreciated.

---

## Privacy & License

- **Zero server processing:** Videos are decoded, repaired, and encoded entirely inside your browser.
- **Code:** [MIT License](LICENSE).
- **Third-party weights & runtimes:** Downloaded ONNX models (`RIFE`, `AMT-S`) and libraries (`onnxruntime-web`, `mediabunny`) remain under their respective upstream licenses.

---

<div align="center">
  Built by <strong>Andrey Begtin</strong> —
  <a href="https://x.com/begtinOji">X (@begtinOji)</a> ·
  <a href="https://t.me/begtinoji">Telegram</a>
</div>
