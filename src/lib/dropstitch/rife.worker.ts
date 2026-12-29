/// <reference lib="webworker" />

import {
  detectCapabilities,
  rifeMidframe,
  seedWebGpuCanaryCache,
  type RifeKind,
} from "./rife";
import type { ComputeBackendPref, WebGpuCanaryStatus } from "./types";

type InferJob = {
  op?: "infer";
  id: number;
  prev: ArrayBuffer;
  next: ArrayBuffer;
  width: number;
  height: number;
  colorMatch: boolean;
  kind: RifeKind;
  t: number;
  ensemble: boolean;
  backendPref?: ComputeBackendPref;
  canarySeed?: Record<string, WebGpuCanaryStatus>;
};

type ProbeJob = {
  op: "probe";
  id: number;
  canarySeed?: Record<string, WebGpuCanaryStatus>;
};

self.onmessage = (event: MessageEvent<InferJob | ProbeJob>) => {
  const msg = event.data;
  if (msg.canarySeed) {
    seedWebGpuCanaryCache(msg.canarySeed);
  }
  if (msg.op === "probe") {
    void detectCapabilities()
      .then((caps) => {
        (self as DedicatedWorkerGlobalScope).postMessage({ id: msg.id, ok: true, caps });
      })
      .catch((e) => {
        (self as DedicatedWorkerGlobalScope).postMessage({
          id: msg.id,
          ok: false,
          error: e instanceof Error ? e.message : "Probe failed",
        });
      });
    return;
  }

  const { id, prev, next, width, height, colorMatch, kind, t, ensemble, backendPref } = msg;
  void (async () => {
    try {
      const { data: out, backend, wasWarm, canaryCache } = await rifeMidframe(
        new Uint8ClampedArray(prev),
        new Uint8ClampedArray(next),
        width,
        height,
        colorMatch,
        kind ?? "425",
        t ?? 0.5,
        Boolean(ensemble),
        backendPref ?? "auto",
        (progress) => {
          (self as DedicatedWorkerGlobalScope).postMessage({
            id,
            kind: "progress",
            progress,
          });
        },
      );
      const data = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
      (self as DedicatedWorkerGlobalScope).postMessage(
        { id, ok: true, data, backend, wasWarm, canaryCache },
        [data],
      );
    } catch (e) {
      (self as DedicatedWorkerGlobalScope).postMessage({
        id,
        ok: false,
        error: e instanceof Error ? e.message : "RIFE failed",
      });
    }
  })();
};
