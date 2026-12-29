import * as ort from "onnxruntime-web/webgpu";
import { colorMatchNeighbors } from "./color";
import { MODEL_CACHE_NAME, modelUrlFor, type RifeKind } from "./model-cache";
import type {
  ActiveBackend,
  ComputeBackendPref,
  ModelLoadProgress,
  WebGpuCanaryStatus,
} from "./types";

export type { RifeKind };

type Pack = "named" | "c7" | "c11" | "named3";
type OrtBackend = Exclude<ActiveBackend, "dis">;

export const ORT_RUNTIME_TAG = "ort1.31.1";

export interface ComputeCapabilities {
  webgpu: boolean;
  wasmThreaded: boolean;
  threads: number;
  adapterInfo?: string;
  webgpuCanary?: Record<string, WebGpuCanaryStatus>;
}

let cachedCaps: ComputeCapabilities | null = null;
let ortEnvConfigured = false;
let currentThreads = 0;

/** Single active session at a time so switching models never leaks 100+ MB in WASM/GPU heap. */
let activeKey: string | null = null;
let activeSession: ort.InferenceSession | null = null;
let sessionLoading: Promise<ort.InferenceSession> | null = null;

/**
 * Per-model WebGPU canary cache (in-worker, seeded from main thread's localStorage).
 * Key: `${adapterInfo}|${kind}|${ORT_RUNTIME_TAG}` -> "verified" | "failed".
 */
const webgpuCanaryCache = new Map<string, WebGpuCanaryStatus>();

const CANARY_MAX_MAD = 1.75;
const CANARY_TIMEOUT_MS = 8_000;

export function canaryKeyFor(adapterInfo: string | undefined, kind: RifeKind): string {
  const norm = (adapterInfo || "unknown-gpu").toLowerCase().replace(/\s+/g, " ").trim();
  return `${norm}|${kind}|${ORT_RUNTIME_TAG}`;
}

export function seedWebGpuCanaryCache(entries: Record<string, WebGpuCanaryStatus>) {
  for (const [k, v] of Object.entries(entries)) {
    if (v === "verified" || v === "failed") {
      webgpuCanaryCache.set(k, v);
    }
  }
}

export function exportWebGpuCanaryCache(): Record<string, WebGpuCanaryStatus> {
  const out: Record<string, WebGpuCanaryStatus> = {};
  for (const [k, v] of webgpuCanaryCache) out[k] = v;
  return out;
}

/**
 * Adaptive thread sizing across laptops and desktop workstations:
 * - 4–6 core laptops (e.g. Intel MacBook Pro): cap at 4 threads so UI/OS stay responsive.
 * - 8–16+ core Apple Silicon / Windows / Linux workstations: scale up to 8 threads (2x faster WASM).
 */
export function recommendedThreads(hardwareConcurrency?: number): number {
  const hc =
    hardwareConcurrency ??
    (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4);
  if (hc <= 6) return Math.max(2, Math.min(4, hc - 1));
  return Math.max(4, Math.min(8, Math.floor(hc * 0.6)));
}

export async function detectCapabilities(): Promise<ComputeCapabilities> {
  if (cachedCaps) {
    return { ...cachedCaps, webgpuCanary: exportWebGpuCanaryCache() };
  }
  const wasmThreaded =
    typeof self !== "undefined" &&
    Boolean((self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated) &&
    typeof SharedArrayBuffer !== "undefined";
  const threads = wasmThreaded ? recommendedThreads() : 1;

  let webgpu = false;
  let adapterInfo: string | undefined;
  try {
    const nav =
      typeof navigator !== "undefined"
        ? (navigator as Navigator & {
            gpu?: {
              requestAdapter: (opts?: { powerPreference?: string }) => Promise<{
                info?: { vendor?: string; architecture?: string; description?: string };
              } | null>;
            };
          })
        : null;
    if (nav?.gpu) {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (adapter) {
        webgpu = true;
        const info = adapter.info;
        if (info) {
          adapterInfo = [info.vendor, info.architecture, info.description]
            .filter(Boolean)
            .join(" ");
        }
      }
    }
  } catch {
    webgpu = false;
  }

  cachedCaps = { webgpu, wasmThreaded, threads, adapterInfo };
  return { ...cachedCaps, webgpuCanary: exportWebGpuCanaryCache() };
}

function configureOrtWasm(threads: number) {
  if (!ortEnvConfigured) {
    const localBase =
      typeof self !== "undefined" && self.location?.origin && self.location.origin !== "null"
        ? `${self.location.origin}/ort/`
        : "/ort/";
    const externalWasmUrl = (
      (import.meta.env?.VITE_ORT_WASM_URL as string | undefined) || ""
    ).trim();
    // Always load the tiny 53 KB ES loader via .js (same-origin) so CDNs serve text/javascript
    // instead of application/octet-stream, and threaded pthread Workers stay same-origin.
    ort.env.wasm.wasmPaths = {
      mjs: `${localBase}ort-wasm-simd-threaded.asyncify.js`,
      wasm: externalWasmUrl || `${localBase}ort-wasm-simd-threaded.asyncify.wasm`,
    };
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;
    ort.env.logLevel = "error";
    ortEnvConfigured = true;
  }
  if (currentThreads !== threads) {
    ort.env.wasm.numThreads = threads;
    currentThreads = threads;
  }
}

function padTo(n: number, k: number, min = 0) {
  const p = Math.ceil(n / k) * k;
  return min > 0 && p < min ? min : p;
}

function padKind(kind: RifeKind) {
  if (kind === "426") return { k: 64, min: 64 };
  if (kind === "amt") return { k: 16, min: 128 };
  return { k: 32, min: 32 };
}

function makeGrid(h: number, w: number): Float32Array {
  const out = new Float32Array(2 * h * w);
  if (w <= 1 || h <= 1) return out;
  for (let y = 0; y < h; y++) {
    const v = (y / (h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1)) * 2 - 1;
      const i = y * w + x;
      out[i] = u;
      out[h * w + i] = v;
    }
  }
  return out;
}

function toNchwPad(rgba: Uint8ClampedArray, w: number, h: number, pw: number, ph: number) {
  const plane = ph * pw;
  const out = new Float32Array(3 * plane);
  for (let y = 0; y < ph; y++) {
    const sy = y < h ? y : h - 1;
    for (let x = 0; x < pw; x++) {
      const sx = x < w ? x : w - 1;
      const si = (sy * w + sx) * 4;
      const o = y * pw + x;
      out[o] = rgba[si]! / 255;
      out[plane + o] = rgba[si + 1]! / 255;
      out[2 * plane + o] = rgba[si + 2]! / 255;
    }
  }
  return out;
}

function fromNchwCrop(t: Float32Array, pw: number, ph: number, w: number, h: number) {
  const out = new Uint8ClampedArray(w * h * 4);
  const plane = ph * pw;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * pw + x;
      const o = (y * w + x) * 4;
      const r = t[i]! * 255;
      const g = t[plane + i]! * 255;
      const b = t[2 * plane + i]! * 255;
      out[o] = r < 0 ? 0 : r > 255 ? 255 : r;
      out[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      out[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      out[o + 3] = 255;
    }
  }
  return out;
}

function packFor(kind: RifeKind, session: ort.InferenceSession): Pack {
  const names = session.inputNames;
  if (names.includes("tenFlow_div")) return "named";
  if (names.includes("img0") && names.includes("img1")) return "named3";
  if (kind === "lite") return "named";
  return "c7";
}

/**
 * Deterministic 128×128 analytical motion test pattern (smooth cosine waves + soft Gaussian disc).
 * Shifting x by +4px gives an exact ground truth at t=0.5 (+2px) so WebGPU GridSample correctness
 * can be verified in ~30ms on Apple Silicon, Windows RTX, Linux Mesa, and Intel Mac GCN-4 alike.
 */
export function buildCanaryPattern(shiftX: number, size = 128): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const cx = size * 0.5 + shiftX;
  const cy = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = x - shiftX;
      const bg =
        118 +
        58 * Math.sin((sx * Math.PI * 2) / 36) * Math.cos((y * Math.PI * 2) / 42);
      const dx = x - cx;
      const dy = y - cy;
      const disc = Math.exp(-(dx * dx + dy * dy) / (2 * 15 * 15));
      const r = Math.max(0, Math.min(255, Math.round(bg * (1 - disc) + 232 * disc)));
      const g = Math.max(0, Math.min(255, Math.round((bg * 0.92 + 10) * (1 - disc) + 186 * disc)));
      const b = Math.max(0, Math.min(255, Math.round((bg * 0.85 + 22) * (1 - disc) + 88 * disc)));
      const o = (y * size + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Mean absolute RGB error inside an interior margin (excludes edge border effects). */
export function interiorRgbMad(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  size = 128,
  margin = 16,
): number {
  let sum = 0;
  let count = 0;
  for (let y = margin; y < size - margin; y++) {
    for (let x = margin; x < size - margin; x++) {
      const o = (y * size + x) * 4;
      sum +=
        Math.abs(a[o]! - b[o]!) +
        Math.abs(a[o + 1]! - b[o + 1]!) +
        Math.abs(a[o + 2]! - b[o + 2]!);
      count += 3;
    }
  }
  return count ? sum / count : 255;
}

async function readResponseWithProgress(
  res: Response,
  kind: RifeKind,
  backend: OrtBackend,
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<Uint8Array> {
  const total = Number(res.headers.get("content-length") || 0) || undefined;
  const reader = res.body?.getReader();
  if (!reader) {
    return new Uint8Array(await res.arrayBuffer());
  }
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastReport = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      const now = performance.now();
      if (now - lastReport > 120) {
        lastReport = now;
        onProgress?.({ stage: "download", kind, backend, loaded, total });
      }
    }
  }
  onProgress?.({ stage: "download", kind, backend, loaded, total: total ?? loaded });
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function fetchModelBytes(
  kind: RifeKind,
  backend: OrtBackend,
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<Uint8Array> {
  const url = modelUrlFor(kind);
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        return new Uint8Array(await hit.arrayBuffer());
      }
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Model fetch failed (${res.status}): ${url}`);
      const bytes = await readResponseWithProgress(res, kind, backend, onProgress);
      void cache
        .put(
          url,
          new Response(new Uint8Array(bytes), {
            headers: {
              "content-type": "application/octet-stream",
              "content-length": String(bytes.byteLength),
            },
          }),
        )
        .catch(() => {});
      return bytes;
    } catch {
      /* fallback to plain fetch */
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Model fetch failed (${res.status}): ${url}`);
  return readResponseWithProgress(res, kind, backend, onProgress);
}

export async function releaseActiveSession() {
  const s = activeSession;
  activeSession = null;
  activeKey = null;
  sessionLoading = null;
  if (s) {
    try {
      await s.release();
    } catch {
      /* ignore */
    }
  }
}

async function ensureSession(
  kind: RifeKind,
  backend: OrtBackend,
  threads: number,
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<{ session: ort.InferenceSession; wasWarm: boolean }> {
  const key = `${kind}:${backend}:${threads}`;
  if (activeSession && activeKey === key) return { session: activeSession, wasWarm: true };
  if (sessionLoading && activeKey === key) {
    return { session: await sessionLoading, wasWarm: false };
  }

  await releaseActiveSession();
  activeKey = key;

  const promise = (async () => {
    configureOrtWasm(backend === "wasm-mt" ? threads : 1);
    const bytes = await fetchModelBytes(kind, backend, onProgress);
    onProgress?.({ stage: "compile", kind, backend });
    const ep = backend === "webgpu" ? "webgpu" : "wasm";
    const s = await ort.InferenceSession.create(bytes, {
      executionProviders: [ep],
      graphOptimizationLevel: "all",
    });
    activeSession = s;
    sessionLoading = null;
    return s;
  })();

  sessionLoading = promise;
  try {
    return { session: await promise, wasWarm: false };
  } catch (e) {
    if (activeKey === key) {
      activeKey = null;
      sessionLoading = null;
    }
    throw e;
  }
}

function packedInput(
  img0: Float32Array,
  img1: Float32Array,
  ph: number,
  pw: number,
  extra: number,
  t: number,
) {
  const plane = ph * pw;
  const out = new Float32Array((6 + extra) * plane);
  out.set(img0, 0);
  out.set(img1, 3 * plane);
  const ts = t < 0 ? 0 : t > 1 ? 1 : t;
  out.fill(ts, 6 * plane, 7 * plane);
  return out;
}

async function runOnce(
  session: ort.InferenceSession,
  pack: Pack,
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  width: number,
  height: number,
  t: number,
  pad: { k: number; min: number },
): Promise<Uint8ClampedArray> {
  const pw = padTo(width, pad.k, pad.min);
  const ph = padTo(height, pad.k, pad.min);
  const img0 = toNchwPad(prev, width, height, pw, ph);
  const img1 = toNchwPad(next, width, height, pw, ph);

  let feeds: Record<string, ort.Tensor>;
  if (pack === "named") {
    feeds = {
      img0: new ort.Tensor("float32", img0, [1, 3, ph, pw]),
      img1: new ort.Tensor("float32", img1, [1, 3, ph, pw]),
      timestep: new ort.Tensor("float32", new Float32Array([t]), [1, 1, 1, 1]),
      tenFlow_div: new ort.Tensor("float32", new Float32Array([pw, ph]), [2]),
      backwarp_tenGrid: new ort.Tensor("float32", makeGrid(ph, pw), [1, 2, ph, pw]),
    };
  } else if (pack === "named3") {
    feeds = {
      img0: new ort.Tensor("float32", img0, [1, 3, ph, pw]),
      img1: new ort.Tensor("float32", img1, [1, 3, ph, pw]),
      timestep: new ort.Tensor("float32", new Float32Array([t]), [1]),
    };
  } else {
    const ch = pack === "c11" ? 11 : 7;
    const packed = packedInput(img0, img1, ph, pw, ch - 6, t);
    feeds = { [session.inputNames[0]!]: new ort.Tensor("float32", packed, [1, ch, ph, pw]) };
  }

  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run(feeds);
    const frame = out.frame ?? out.output ?? out[session.outputNames[0]!];
    if (!frame) throw new Error("Interpolator produced no frame.");
    const rawData = await frame.getData();
    const data = rawData as Float32Array;
    const mid = data[(data.length / 2) | 0] ?? 0;
    const last = data[data.length - 1] ?? 0;
    if (!Number.isFinite(data[0]!) || !Number.isFinite(mid) || !Number.isFinite(last)) {
      throw new Error("Interpolator returned NaN.");
    }
    return fromNchwCrop(data, pw, ph, width, height);
  } finally {
    for (const tensor of Object.values(feeds)) {
      try {
        tensor.dispose();
      } catch {
        /* ignore */
      }
    }
    if (out) {
      for (const tensor of Object.values(out)) {
        try {
          tensor.dispose();
        } catch {
          /* ignore */
        }
      }
    }
  }
}

async function verifyWebGpuSession(
  session: ort.InferenceSession,
  pack: Pack,
  kind: RifeKind,
  adapterInfo: string | undefined,
): Promise<void> {
  const key = canaryKeyFor(adapterInfo, kind);
  const existing = webgpuCanaryCache.get(key);
  if (existing === "verified") return;
  if (existing === "failed") {
    throw new Error(`WebGPU canary previously failed for ${kind} on this GPU driver.`);
  }

  const size = 128;
  const p0 = buildCanaryPattern(0, size);
  const p1 = buildCanaryPattern(4, size);
  const truth = buildCanaryPattern(2, size);
  const pad = padKind(kind);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pred = await Promise.race([
      runOnce(session, pack, p0, p1, size, size, 0.5, pad),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("WebGPU canary timed out")),
          CANARY_TIMEOUT_MS,
        );
      }),
    ]);
    if (timer) clearTimeout(timer);
    const mad = interiorRgbMad(pred, truth, size, 16);
    if (!Number.isFinite(mad) || mad > CANARY_MAX_MAD) {
      webgpuCanaryCache.set(key, "failed");
      throw new Error(
        `WebGPU GridSample canary failed (MAD ${mad.toFixed(2)} > ${CANARY_MAX_MAD}) — switching to accurate WASM.`,
      );
    }
    webgpuCanaryCache.set(key, "verified");
  } catch (e) {
    if (timer) clearTimeout(timer);
    webgpuCanaryCache.set(key, "failed");
    throw e;
  }
}

function averageFrames(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  const out = new Uint8ClampedArray(a.length);
  for (let i = 0; i < a.length; i++) out[i] = ((a[i] ?? 0) + (b[i] ?? 0) + 1) >> 1;
  return out;
}

function backendCascade(
  pref: ComputeBackendPref,
  caps: ComputeCapabilities,
  kind: RifeKind,
): OrtBackend[] {
  const wasmChain: OrtBackend[] = caps.wasmThreaded ? ["wasm-mt", "wasm-st"] : ["wasm-st"];
  if (pref === "wasm-st") return ["wasm-st"];
  if (pref === "wasm-mt") return wasmChain;
  if (pref === "webgpu") {
    return caps.webgpu ? ["webgpu", ...wasmChain] : wasmChain;
  }
  // Auto mode: try WebGPU first whenever the adapter hasn't failed the 30ms ground-truth canary.
  // Healthy Apple Silicon / Windows NVIDIA / Vulkan GPUs pass canary & run 5–20× faster;
  // buggy drivers (e.g. AMD GCN-4 GridSample) fail canary once, cache "failed", and stay bit-accurate on WASM-MT.
  const cKey = canaryKeyFor(caps.adapterInfo, kind);
  const canary = webgpuCanaryCache.get(cKey);
  if (caps.webgpu && canary !== "failed") {
    return ["webgpu", ...wasmChain];
  }
  return wasmChain;
}

export async function rifeMidframe(
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  width: number,
  height: number,
  doColorMatch: boolean,
  kind: RifeKind = "425",
  t = 0.5,
  ensemble = false,
  backendPref: ComputeBackendPref = "auto",
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<{
  data: Uint8ClampedArray;
  backend: OrtBackend;
  wasWarm: boolean;
  canaryCache: Record<string, WebGpuCanaryStatus>;
}> {
  const caps = await detectCapabilities();
  const candidates = backendCascade(backendPref, caps, kind);
  const pad = padKind(kind);
  const ts = t < 0 ? 0 : t > 1 ? 1 : t;

  const errors: string[] = [];
  for (const backend of candidates) {
    try {
      const { session, wasWarm } = await ensureSession(kind, backend, caps.threads, onProgress);
      const pack = packFor(kind, session);
      // In Auto mode, verify WebGPU numerical fidelity via 30ms 128×128 ground-truth canary once per GPU+model.
      // Explicit "webgpu" user override skips canary block if user wants to force-test experimental WebGPU.
      if (backend === "webgpu" && backendPref === "auto") {
        await verifyWebGpuSession(session, pack, kind, caps.adapterInfo);
      }
      let rgb = await runOnce(session, pack, prev, next, width, height, ts, pad);
      if (ensemble) {
        const bwd = await runOnce(session, pack, next, prev, width, height, 1 - ts, pad);
        rgb = averageFrames(rgb, bwd);
      }
      if (doColorMatch) {
        rgb = new Uint8ClampedArray(colorMatchNeighbors(rgb, prev, next, ts));
      }
      return {
        data: rgb,
        backend,
        wasWarm,
        canaryCache: exportWebGpuCanaryCache(),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`[${backend}] ${msg}`);
      await releaseActiveSession();
      if (backend === "webgpu") {
        webgpuCanaryCache.set(canaryKeyFor(caps.adapterInfo, kind), "failed");
      }
    }
  }
  throw new Error(
    errors[0]
      ? `Neural inference failed: ${errors.join(" | ")}`
      : "RIFE inference failed on all backends.",
  );
}
