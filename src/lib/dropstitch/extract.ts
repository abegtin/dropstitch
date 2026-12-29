import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from "mediabunny";
import { lumaFromImageData as lumaOf } from "./luma";
import type { ClipColorSpace, VfrInfo } from "./types";

let proresReady: Promise<void> | null = null;

/** Lazy-load the WASM ProRes decoder only when opening a .mov / ProRes track. */
function ensureProres(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (!proresReady) {
    proresReady = import("@mediabunny/prores").then(({ registerProresDecoder }) => {
      registerProresDecoder();
    });
  }
  return proresReady;
}

const STANDARD_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60] as const;

/**
 * Infer exact clip FPS without mis-snapping 30.000 -> 29.97 or 24.000 -> 23.976.
 * Uses median inter-frame timestamp delta and picks the nearest standard rate within tight tolerance.
 */
export function inferFps(timestamps: number[], fallback = 24): number {
  let fps = fallback;
  if (timestamps.length >= 2) {
    const deltas: number[] = [];
    for (let i = 1; i < timestamps.length; i++) {
      const dt = timestamps[i]! - timestamps[i - 1]!;
      if (dt > 1e-4 && dt < 0.5) deltas.push(dt);
    }
    if (deltas.length >= 2) {
      deltas.sort((a, b) => a - b);
      const mid = deltas.length >> 1;
      const medDt = deltas.length % 2 ? deltas[mid]! : (deltas[mid - 1]! + deltas[mid]!) / 2;
      if (medDt > 1e-4) fps = 1 / medDt;
    } else {
      const span = timestamps[timestamps.length - 1]! - timestamps[0]!;
      if (span > 0.05) fps = (timestamps.length - 1) / span;
    }
  }
  if (!Number.isFinite(fps) || fps < 8 || fps > 120) fps = fallback;

  let bestRate: number | null = null;
  let bestDiff = Infinity;
  for (const c of STANDARD_FPS) {
    const diff = Math.abs(fps - c);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestRate = c;
    }
  }
  if (bestRate != null && bestDiff <= 0.012) return bestRate;
  if (bestRate != null && bestDiff <= 0.15 && (bestRate === 25 || bestRate === 48 || bestRate === 50)) {
    return bestRate;
  }
  return Math.round(fps * 1000) / 1000;
}

/** Detect Variable Frame Rate (VFR) / irregular PTS deltas from decoded sample timestamps. */
export function analyzeVfr(timestamps: number[]): VfrInfo {
  const deltas: number[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    const dt = timestamps[i]! - timestamps[i - 1]!;
    if (dt > 1e-4 && dt < 1.0) deltas.push(dt);
  }
  if (deltas.length < 4) {
    return { isVfr: false, jitterPct: 0, minFps: 0, maxFps: 0 };
  }
  const sorted = [...deltas].sort((a, b) => a - b);
  const med = sorted[sorted.length >> 1]!;
  const p05 = sorted[Math.floor(sorted.length * 0.05)]!;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
  let irregular = 0;
  for (const dt of deltas) {
    if (Math.abs(dt - med) / med > 0.12) irregular++;
  }
  const jitterPct = (irregular / deltas.length) * 100;
  return {
    isVfr: jitterPct >= 2 || (p95 - p05) / med > 0.18,
    jitterPct,
    minFps: Math.round((1 / Math.max(p95, 1e-4)) * 10) / 10,
    maxFps: Math.round((1 / Math.max(p05, 1e-4)) * 10) / 10,
  };
}

export { lumaFromImageData } from "./luma";

const ANALYSIS_W = 160;
const THUMB_EDGE = 256;
const PRECACHE_EDGE = 960;
const MAX_PRECACHE_FRAMES = 180;
const MAX_FRAMES = 3600;
const MAX_EDGE = 1280;
const MAX_SOURCE_EDGE = 4096;

export function fitSize(w: number, h: number, maxEdge: number) {
  if (w <= maxEdge && h <= maxEdge) {
    return { w: Math.max(2, w & ~1), h: Math.max(2, h & ~1) };
  }
  if (w >= h) return { w: maxEdge & ~1, h: Math.max(2, Math.round((h / w) * maxEdge) & ~1) };
  return { w: Math.max(2, Math.round((w / h) * maxEdge) & ~1), h: maxEdge & ~1 };
}

export type FileSession = {
  input: Input;
  sink: VideoSampleSink;
  timestamps: number[];
  fps: number;
  width: number;
  height: number;
  workW: number;
  workH: number;
  analysisW: number;
  analysisH: number;
  codec?: string;
  vfr: VfrInfo;
  colorSpace?: ClipColorSpace;
  rotation?: number;
};

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener("seeked", done);
      resolve();
    };
    video.addEventListener("seeked", done);
    const t = Math.min(Math.max(0, time), Math.max(0, video.duration - 0.001));
    if (Math.abs(video.currentTime - t) < 0.0005) {
      video.removeEventListener("seeked", done);
      resolve();
      return;
    }
    video.currentTime = t;
    window.setTimeout(() => {
      video.removeEventListener("seeked", done);
      resolve();
    }, 700);
  });
}

export async function loadVideo(file: File): Promise<HTMLVideoElement> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not read this video in the browser."));
  });
  return video;
}

function drawToData(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w: number,
  h: number,
) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  draw(ctx, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export async function extractAnalysisFromFile(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<{
  session: FileSession;
  lumas: Uint8Array[];
  thumbs: ImageData[];
  initialPreviews: Map<number, ImageData>;
} | null> {
  try {
    if (/\.mov$/i.test(file.name) || file.type === "video/quicktime") {
      await ensureProres();
    }
    const input = new Input({
      source: new BlobSource(file),
      formats: ALL_FORMATS,
    });
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      await input.dispose();
      return null;
    }
    const codec = (await track.getCodec()) ?? undefined;
    if (codec === "prores") {
      await ensureProres();
    }
    const ok = await track.canDecode();
    if (!ok) {
      await input.dispose();
      if (codec === "prores") {
        throw new Error(
          "This ProRes profile could not be decoded. 422, HQ, LT and Proxy (.mov) should open.",
        );
      }
      return null;
    }

    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const { w: workW, h: workH } = fitSize(width, height, MAX_EDGE);

    const sink = new VideoSampleSink(track);
    const aw = ANALYSIS_W;
    const ah = Math.max(2, Math.round((height / width) * aw) & ~1);
    const { w: tw, h: th } = fitSize(width, height, THUMB_EDGE);
    const { w: pw, h: ph } = fitSize(width, height, PRECACHE_EDGE);

    const lumas: Uint8Array[] = [];
    const thumbs: ImageData[] = [];
    const timestamps: number[] = [];
    const initialPreviews = new Map<number, ImageData>();

    const aCanvas = document.createElement("canvas");
    aCanvas.width = aw;
    aCanvas.height = ah;
    const aCtx = aCanvas.getContext("2d", { willReadFrequently: true })!;
    aCtx.imageSmoothingEnabled = true;
    aCtx.imageSmoothingQuality = "high";
    const tCanvas = document.createElement("canvas");
    tCanvas.width = tw;
    tCanvas.height = th;
    const tCtx = tCanvas.getContext("2d", { willReadFrequently: true })!;
    tCtx.imageSmoothingEnabled = true;
    tCtx.imageSmoothingQuality = "high";
    const pCanvas = document.createElement("canvas");
    pCanvas.width = pw;
    pCanvas.height = ph;
    const pCtx = pCanvas.getContext("2d", { willReadFrequently: true })!;
    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = "high";

    let i = 0;
    let colorSpace: ClipColorSpace | undefined;
    let rotation: number | undefined;
    for await (const sample of sink.samples()) {
      if (i >= MAX_FRAMES) {
        sample.close();
        break;
      }
      if (i === 0) {
        if (sample.colorSpace) {
          colorSpace = {
            primaries: sample.colorSpace.primaries ?? null,
            transfer: sample.colorSpace.transfer ?? null,
            matrix: sample.colorSpace.matrix ?? null,
            fullRange: sample.colorSpace.fullRange ?? null,
          };
        }
        if (typeof sample.rotation === "number") {
          rotation = sample.rotation;
        }
      }
      timestamps.push(sample.timestamp);
      // Anti-aliased multi-step pyramid downscale (source -> 960px -> 256px -> 160px):
      // avoids Skia single-step 12x-24x bilinear aliasing that inflates textured baseline MAD and hides subtle drops.
      sample.draw(pCtx, 0, 0, pw, ph);
      tCtx.drawImage(pCanvas, 0, 0, tw, th);
      aCtx.drawImage(tCanvas, 0, 0, aw, ah);
      lumas.push(lumaOf(aCtx.getImageData(0, 0, aw, ah)));
      thumbs.push(tCtx.getImageData(0, 0, tw, th));
      // Warm RAM preview cache in the same 1-pass decode so first Space playback is instant 24/30fps
      if (i < MAX_PRECACHE_FRAMES) {
        initialPreviews.set(i, pCtx.getImageData(0, 0, pw, ph));
      }
      sample.close();
      i++;
      onProgress?.(i, Math.min(MAX_FRAMES, i + 8));
    }

    if (lumas.length < 3) {
      await input.dispose();
      return null;
    }

    const fps = inferFps(timestamps);
    const vfr = analyzeVfr(timestamps);
    onProgress?.(lumas.length, lumas.length);
    return {
      session: {
        input,
        sink,
        timestamps,
        fps,
        width,
        height,
        workW,
        workH,
        analysisW: aw,
        analysisH: ah,
        codec,
        vfr,
        colorSpace,
        rotation,
      },
      lumas,
      thumbs,
      initialPreviews,
    };
  } catch (e) {
    if (e instanceof Error && /ProRes/i.test(e.message)) throw e;
    return null;
  }
}

export async function grabSampleFrame(
  session: FileSession,
  index: number,
  w = session.workW,
  h = session.workH,
): Promise<ImageData> {
  const ts = session.timestamps[Math.max(0, Math.min(index, session.timestamps.length - 1))]!;
  const sample: VideoSample | null = await session.sink.getSample(ts);
  if (!sample) throw new Error("Could not decode that frame.");
  try {
    return drawToData((ctx, dw, dh) => sample.draw(ctx, 0, 0, dw, dh), w, h);
  } finally {
    sample.close();
  }
}

/**
 * 1-pass O(N) sequential streaming decode over session.sink.samples().
 * 5–15× faster than calling getSample(ts) per frame on H.264/ProRes during export.
 */
export async function streamSampleFrames(
  session: FileSession,
  w: number,
  h: number,
  maxCount: number,
  onOrigFrame: (index: number, drawTo: (ctx: CanvasRenderingContext2D) => void) => Promise<void>,
): Promise<void> {
  let i = 0;
  for await (const sample of session.sink.samples()) {
    if (i >= maxCount) {
      sample.close();
      break;
    }
    try {
      await onOrigFrame(i, (ctx) => sample.draw(ctx, 0, 0, w, h));
    } finally {
      sample.close();
    }
    i++;
  }
}

/**
 * Sequential hardware-accelerated frame stream for a contiguous playback range [startIdx..endIdx].
 * Uses Mediabunny's optimized samplesAtTimestamps() (decodes each packet at most once, O(N) instead of O(N^2) random seeks).
 */
export async function* streamPreviewRange(
  session: FileSession,
  startIdx: number,
  endIdx: number,
  maxEdge = PRECACHE_EDGE,
): AsyncGenerator<{ index: number; frame: ImageData }, void, unknown> {
  const lo = Math.max(0, Math.min(startIdx, session.timestamps.length - 1));
  const hi = Math.max(lo, Math.min(endIdx, session.timestamps.length - 1));
  const indices: number[] = [];
  const tsList: number[] = [];
  for (let i = lo; i <= hi; i++) {
    indices.push(i);
    tsList.push(session.timestamps[i]!);
  }
  const { w, h } = fitSize(session.width, session.height, maxEdge);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "medium";

  let k = 0;
  for await (const sample of session.sink.samplesAtTimestamps(tsList)) {
    const idx = indices[k++]!;
    if (!sample) continue;
    try {
      sample.draw(ctx, 0, 0, w, h);
      yield { index: idx, frame: ctx.getImageData(0, 0, w, h) };
    } finally {
      sample.close();
    }
  }
}

export async function extractAnalysisSeek(
  video: HTMLVideoElement,
  fps: number,
  onProgress?: (done: number, total: number) => void,
): Promise<{
  lumas: Uint8Array[];
  thumbs: ImageData[];
  frameCount: number;
  workW: number;
  workH: number;
  analysisW: number;
  analysisH: number;
}> {
  const frameCount = Math.min(MAX_FRAMES, Math.max(2, Math.round(video.duration * fps)));
  const aw = ANALYSIS_W;
  const ah = Math.max(2, Math.round((video.videoHeight / video.videoWidth) * aw) & ~1);
  const { w: tw, h: th } = fitSize(video.videoWidth, video.videoHeight, THUMB_EDGE);
  const { w: pw, h: ph } = fitSize(video.videoWidth, video.videoHeight, PRECACHE_EDGE);
  const { w: workW, h: workH } = fitSize(video.videoWidth, video.videoHeight, MAX_EDGE);

  const pCanvas = document.createElement("canvas");
  pCanvas.width = pw;
  pCanvas.height = ph;
  const pCtx = pCanvas.getContext("2d", { willReadFrequently: true })!;
  pCtx.imageSmoothingEnabled = true;
  pCtx.imageSmoothingQuality = "high";
  const tCanvas = document.createElement("canvas");
  tCanvas.width = tw;
  tCanvas.height = th;
  const tCtx = tCanvas.getContext("2d", { willReadFrequently: true })!;
  tCtx.imageSmoothingEnabled = true;
  tCtx.imageSmoothingQuality = "high";
  const aCanvas = document.createElement("canvas");
  aCanvas.width = aw;
  aCanvas.height = ah;
  const aCtx = aCanvas.getContext("2d", { willReadFrequently: true })!;
  aCtx.imageSmoothingEnabled = true;
  aCtx.imageSmoothingQuality = "high";

  const lumas: Uint8Array[] = [];
  const thumbs: ImageData[] = [];

  for (let i = 0; i < frameCount; i++) {
    await seek(video, (i + 0.02) / fps);
    pCtx.drawImage(video, 0, 0, pw, ph);
    tCtx.drawImage(pCanvas, 0, 0, tw, th);
    aCtx.drawImage(tCanvas, 0, 0, aw, ah);
    lumas.push(lumaOf(aCtx.getImageData(0, 0, aw, ah)));
    thumbs.push(tCtx.getImageData(0, 0, tw, th));
    onProgress?.(i + 1, frameCount);
  }

  return { lumas, thumbs, frameCount, workW, workH, analysisW: aw, analysisH: ah };
}

export async function grabSeekFrame(
  video: HTMLVideoElement,
  index: number,
  fps: number,
  workW: number,
  workH: number,
): Promise<ImageData> {
  const c = document.createElement("canvas");
  c.width = workW;
  c.height = workH;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  await seek(video, (index + 0.02) / fps);
  ctx.drawImage(video, 0, 0, workW, workH);
  return ctx.getImageData(0, 0, workW, workH);
}

export { MAX_FRAMES, MAX_EDGE, MAX_SOURCE_EDGE, ANALYSIS_W };
