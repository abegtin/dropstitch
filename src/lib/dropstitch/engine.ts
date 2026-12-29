import { fitSize } from "./extract";
import { dlog } from "./debug-log";
import type {
  ActiveBackend,
  ComputeBackendPref,
  ModelLoadProgress,
  Quality,
  WebGpuCanaryStatus,
} from "./types";
import type { ComputeCapabilities, RifeKind } from "./rife";

const CANARY_STORAGE_KEY = "dropstitch.webgpuCanary.v1";

export function loadCanaryCache(): Record<string, WebGpuCanaryStatus> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(CANARY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, WebGpuCanaryStatus> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === "verified" || v === "failed") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveCanaryCache(entries: Record<string, WebGpuCanaryStatus> | undefined) {
  if (!entries || typeof localStorage === "undefined") return;
  try {
    const merged = { ...loadCanaryCache(), ...entries };
    localStorage.setItem(CANARY_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    /* ignore quota/privacy errors */
  }
}

export function rifeKind(quality: Quality): RifeKind | null {
  if (quality === "rife426") return "426";
  if (quality === "rife425") return "425";
  if (quality === "amt") return "amt";
  if (quality === "rife") return "lite";
  return null;
}

export function imageDataFrom(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): ImageData {
  return new ImageData(new Uint8ClampedArray(data), width, height);
}

export function scaleImage(img: ImageData, w: number, h: number): ImageData {
  if (img.width === w && img.height === h) return img;
  const src = document.createElement("canvas");
  src.width = img.width;
  src.height = img.height;
  src.getContext("2d")!.putImageData(img, 0, 0);
  const dst = document.createElement("canvas");
  dst.width = w;
  dst.height = h;
  const ctx = dst.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

type WorkerOk = { id: number; ok: true; data: ArrayBuffer };
type RifeProgressMsg = { id: number; kind: "progress"; progress: ModelLoadProgress };
type RifeOk = {
  id: number;
  ok: true;
  data?: ArrayBuffer;
  backend?: Exclude<ActiveBackend, "dis">;
  wasWarm?: boolean;
  caps?: ComputeCapabilities;
  canaryCache?: Record<string, WebGpuCanaryStatus>;
};
type WorkerErr = { id: number; ok: false; error: string };

let worker: Worker | null = null;
let jobId = 0;
const jobs = new Map<
  number,
  { resolve: (v: Uint8ClampedArray) => void; reject: (e: Error) => void }
>();

let rifeWorker: Worker | null = null;
const rifeJobs = new Map<
  number,
  {
    resolve: (v: {
      data?: Uint8ClampedArray;
      backend?: Exclude<ActiveBackend, "dis">;
      wasWarm?: boolean;
      caps?: ComputeCapabilities;
    }) => void;
    reject: (e: Error) => void;
    onProgress?: (p: ModelLoadProgress) => void;
  }
>();

const RIFE_TIMEOUT_MS = 150_000;

function resetRifeWorker(reason: string) {
  const w = rifeWorker;
  rifeWorker = null;
  if (!w && rifeJobs.size === 0) return;
  dlog("rife.reset", { reason, pending: rifeJobs.size });
  if (w) {
    w.onmessage = null;
    w.onerror = null;
    w.terminate();
  }
  const err = new Error("RIFE worker reset");
  for (const job of rifeJobs.values()) job.reject(err);
  rifeJobs.clear();
}

export function resetAiWorker() {
  resetRifeWorker("manual-reset");
}

export function stopInterpWorker() {
  worker?.terminate();
  worker = null;
  for (const job of jobs.values()) job.reject(new Error("Cancelled"));
  jobs.clear();
  resetRifeWorker("stop");
}

function ensureWorker(): Worker {
  if (worker) return worker;
  dlog("worker.create");
  const w = new Worker(new URL("./interpolate.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (ev: MessageEvent<WorkerOk | WorkerErr>) => {
    const job = jobs.get(ev.data.id);
    if (!job) return;
    jobs.delete(ev.data.id);
    if (ev.data.ok) job.resolve(new Uint8ClampedArray(ev.data.data));
    else job.reject(new Error(ev.data.error));
  };
  w.onerror = (ev) => {
    dlog("worker.error", { message: ev.message });
    const err = new Error(ev.message || "Interpolate worker crashed");
    for (const job of jobs.values()) job.reject(err);
    jobs.clear();
    w.terminate();
    if (worker === w) worker = null;
  };
  worker = w;
  return w;
}

function ensureRifeWorker(): Worker {
  if (rifeWorker) return rifeWorker;
  dlog("rife.worker.create");
  const w = new Worker(new URL("./rife.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (ev: MessageEvent<RifeProgressMsg | RifeOk | WorkerErr>) => {
    const msg = ev.data;
    if ("progress" in msg) {
      rifeJobs.get(msg.id)?.onProgress?.(msg.progress);
      return;
    }
    const job = rifeJobs.get(msg.id);
    if (!job) return;
    rifeJobs.delete(msg.id);
    if (msg.ok) {
      if (msg.canaryCache) saveCanaryCache(msg.canaryCache);
      job.resolve({
        data: msg.data ? new Uint8ClampedArray(msg.data) : undefined,
        backend: msg.backend,
        wasWarm: msg.wasWarm,
        caps: msg.caps,
      });
    } else {
      job.reject(new Error(msg.error));
    }
  };
  w.onerror = (ev) => {
    dlog("rife.worker.error", { message: ev.message });
    const err = new Error(ev.message || "RIFE worker crashed");
    for (const job of rifeJobs.values()) job.reject(err);
    rifeJobs.clear();
    w.terminate();
    if (rifeWorker === w) rifeWorker = null;
  };
  rifeWorker = w;
  return w;
}

export async function probeComputeCapabilities(): Promise<ComputeCapabilities> {
  return new Promise((resolve) => {
    const id = ++jobId;
    const timer = window.setTimeout(() => {
      rifeJobs.delete(id);
      resolve({
        webgpu: false,
        wasmThreaded: Boolean(window.crossOriginIsolated),
        threads: window.crossOriginIsolated ? 2 : 1,
      });
    }, 5000);

    rifeJobs.set(id, {
      resolve: (v) => {
        window.clearTimeout(timer);
        resolve(
          v.caps ?? {
            webgpu: false,
            wasmThreaded: Boolean(window.crossOriginIsolated),
            threads: 1,
          },
        );
      },
      reject: () => {
        window.clearTimeout(timer);
        resolve({
          webgpu: false,
          wasmThreaded: Boolean(window.crossOriginIsolated),
          threads: 1,
        });
      },
    });

    try {
      const w = ensureRifeWorker();
      w.postMessage({ op: "probe", id, canarySeed: loadCanaryCache() });
    } catch {
      rifeJobs.delete(id);
      window.clearTimeout(timer);
      resolve({
        webgpu: false,
        wasmThreaded: Boolean(window.crossOriginIsolated),
        threads: 1,
      });
    }
  });
}

function interpolateRifeOffThread(
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  width: number,
  height: number,
  colorMatch: boolean,
  kind: RifeKind,
  t: number,
  ensemble: boolean,
  backendPref: ComputeBackendPref,
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<{ data: Uint8ClampedArray; backend: Exclude<ActiveBackend, "dis">; wasWarm: boolean }> {
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    const timer = window.setTimeout(() => {
      if (!rifeJobs.has(id)) return;
      rifeJobs.delete(id);
      dlog("rife.timeout", { id, kind, width, height });
      resetRifeWorker("timeout");
      reject(new Error("RIFE timed out"));
    }, RIFE_TIMEOUT_MS);
    const finish = (fn: () => void) => {
      window.clearTimeout(timer);
      fn();
    };
    rifeJobs.set(id, {
      onProgress,
      resolve: (v) =>
        finish(() => {
          if (!v.data) reject(new Error("RIFE returned empty buffer"));
          else {
            resolve({
              data: v.data,
              backend: v.backend ?? "wasm-st",
              wasWarm: Boolean(v.wasWarm),
            });
          }
        }),
      reject: (e) => finish(() => reject(e)),
    });
    try {
      const w = ensureRifeWorker();
      const prevBuf = prev.buffer.slice(prev.byteOffset, prev.byteOffset + prev.byteLength);
      const nextBuf = next.buffer.slice(next.byteOffset, next.byteOffset + next.byteLength);
      w.postMessage(
        {
          op: "infer",
          id,
          prev: prevBuf,
          next: nextBuf,
          width,
          height,
          colorMatch,
          kind,
          t,
          ensemble,
          backendPref,
          canarySeed: loadCanaryCache(),
        },
        [prevBuf, nextBuf],
      );
    } catch (e) {
      rifeJobs.delete(id);
      finish(() => reject(e instanceof Error ? e : new Error(String(e))));
    }
  });
}

function interpolateOffThread(
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  width: number,
  height: number,
  quality: Quality,
  colorMatch: boolean,
  t = 0.5,
): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    try {
      const w = ensureWorker();
      const id = ++jobId;
      jobs.set(id, { resolve, reject });
      const prevBuf = prev.buffer.slice(prev.byteOffset, prev.byteOffset + prev.byteLength);
      const nextBuf = next.buffer.slice(next.byteOffset, next.byteOffset + next.byteLength);
      w.postMessage({ id, prev: prevBuf, next: nextBuf, width, height, quality, colorMatch, t }, [
        prevBuf,
        nextBuf,
      ]);
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

export interface RepairFrameResult {
  frame: ImageData;
  backend: ActiveBackend;
  ms: number;
  wasWarm: boolean;
}

export async function repairMarkerDetailed(
  prev: ImageData,
  next: ImageData,
  quality: Quality,
  colorMatch: boolean,
  maxEdge = 480,
  t = 0.5,
  ensemble = false,
  backendPref: ComputeBackendPref = "auto",
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<RepairFrameResult> {
  const neural = rifeKind(quality);
  const cap = Math.max(64, maxEdge);
  const { w, h } = fitSize(prev.width, prev.height, cap);
  const a = w === prev.width && h === prev.height ? prev : scaleImage(prev, w, h);
  const b = w === next.width && h === next.height ? next : scaleImage(next, w, h);
  await yieldToUi();
  const t0 = performance.now();
  const run = () =>
    interpolateRifeOffThread(
      a.data,
      b.data,
      w,
      h,
      colorMatch,
      neural!,
      t,
      ensemble,
      backendPref,
      onProgress,
    );

  try {
    let mid: Uint8ClampedArray;
    let usedBackend: ActiveBackend = "dis";
    let wasWarm = true;
    if (neural) {
      try {
        const res = await run();
        mid = res.data;
        usedBackend = res.backend;
        wasWarm = res.wasWarm;
      } catch (e) {
        dlog("rife.fail", {
          message: e instanceof Error ? e.message : String(e),
          quality,
        });
        resetRifeWorker("fail");
        dlog("rife.retry");
        const retryPref: ComputeBackendPref = backendPref === "webgpu" ? "auto" : backendPref;
        const res = await interpolateRifeOffThread(
          a.data,
          b.data,
          w,
          h,
          colorMatch,
          neural,
          t,
          ensemble,
          retryPref,
          onProgress,
        );
        mid = res.data;
        usedBackend = res.backend;
        wasWarm = res.wasWarm;
      }
    } else {
      mid = await interpolateOffThread(a.data, b.data, w, h, quality, colorMatch, t);
      usedBackend = "dis";
    }
    const ms = Math.round(performance.now() - t0);
    dlog(neural ? "rife.done" : "worker.done", {
      ms,
      w,
      h,
      quality,
      backend: usedBackend,
      wasWarm,
      t: Number(t.toFixed(3)),
      ensemble: Boolean(neural && ensemble),
    });
    const out = imageDataFrom(mid, w, h);
    const frame =
      out.width === prev.width && out.height === prev.height
        ? out
        : scaleImage(out, prev.width, prev.height);
    return { frame, backend: usedBackend, ms, wasWarm };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    dlog(neural ? "rife.fail" : "worker.fail", {
      message: msg,
      quality,
    });
    if (neural) {
      resetRifeWorker("fail-final");
      // Never silently degrade a selected neural model into DIS Optical Flow (causes heavy warping artifacts).
      // Surface the real failure so the user can retry, switch backend, or explicitly pick DIS Flow.
      throw new Error(msg || "Neural model failed to initialize.");
    }
    throw e instanceof Error ? e : new Error("Interpolate worker failed");
  }
}

export async function repairMarker(
  prev: ImageData,
  next: ImageData,
  quality: Quality,
  colorMatch: boolean,
  maxEdge = 480,
  t = 0.5,
  ensemble = false,
  backendPref: ComputeBackendPref = "auto",
): Promise<ImageData> {
  const res = await repairMarkerDetailed(
    prev,
    next,
    quality,
    colorMatch,
    maxEdge,
    t,
    ensemble,
    backendPref,
  );
  return res.frame;
}

export const BLACK_INSERT_COUNT = 8;

export function makeBlackFrame(width: number, height: number): ImageData {
  const img = new ImageData(width, height);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  return img;
}

export function makeBlackFrames(
  width: number,
  height: number,
  count = BLACK_INSERT_COUNT,
): ImageData[] {
  const frame = makeBlackFrame(width, height);
  return Array.from({ length: count }, () => frame);
}

let bgWork = true;

export function setBackgroundWork(on: boolean) {
  bgWork = on;
}

function pump(done: () => void) {
  try {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => done();
    ch.port2.postMessage(0);
  } catch {
    setTimeout(done, 0);
  }
}

/** Yield so React can paint. Must not hang if the tab is in the background (rAF is frozen then). */
export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const hidden = typeof document !== "undefined" && document.visibilityState !== "visible";
    if (hidden || !bgWork || typeof requestAnimationFrame !== "function") {
      pump(done);
      return;
    }
    const onHide = () => {
      if (document.visibilityState !== "visible") {
        document.removeEventListener("visibilitychange", onHide);
        pump(done);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    requestAnimationFrame(() => {
      document.removeEventListener("visibilitychange", onHide);
      done();
    });
  });
}

export function betweenMarks(): Promise<void> {
  const hidden = typeof document !== "undefined" && document.visibilityState !== "visible";
  if (hidden || bgWork) return Promise.resolve();
  return new Promise((r) => setTimeout(r, 30));
}
