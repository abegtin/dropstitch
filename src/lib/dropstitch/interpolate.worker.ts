/// <reference lib="webworker" />

import { interpolateMidframe } from "./interpolate";
import type { Quality } from "./types";

type Job = {
  id: number;
  prev: ArrayBuffer;
  next: ArrayBuffer;
  width: number;
  height: number;
  quality: Quality;
  colorMatch: boolean;
  t: number;
};

self.onmessage = (event: MessageEvent<Job>) => {
  const { id, prev, next, width, height, quality, colorMatch, t } = event.data;
  try {
    const out = interpolateMidframe(
      new Uint8ClampedArray(prev),
      new Uint8ClampedArray(next),
      width,
      height,
      quality,
      colorMatch,
      t ?? 0.5,
    );
    const data = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    (self as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, data }, [data]);
  } catch (e) {
    (self as DedicatedWorkerGlobalScope).postMessage({
      id,
      ok: false,
      error: e instanceof Error ? e.message : "Interpolate failed in worker",
    });
  }
};
