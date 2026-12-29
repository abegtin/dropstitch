import type { Quality } from "./types";

export type RifeKind = "426" | "425" | "amt" | "lite";

export const MODEL_CACHE_NAME = "dropstitch-models-v2";

export const MODELS_BASE = (
  (import.meta.env?.VITE_MODELS_BASE_URL as string | undefined) || "/models"
).replace(/\/+$/, "");

export interface ModelCatalogItem {
  kind: RifeKind;
  quality: Exclude<Quality, "dis">;
  file: string;
  label: string;
  badge: string;
  speedTag: string;
  sizeMb: number;
  note: string;
}

export const MODEL_CATALOG: ModelCatalogItem[] = [
  {
    kind: "426",
    quality: "rife426",
    file: "rife426.onnx",
    label: "RIFE 4.26",
    badge: "Default",
    speedTag: "Balanced",
    sizeMb: 22.9,
    note: "Sharpest detail on textures, foliage, vehicles & architecture",
  },
  {
    kind: "425",
    quality: "rife425",
    file: "rife425.onnx",
    label: "RIFE 4.25",
    badge: "Natural",
    speedTag: "Balanced",
    sizeMb: 22.7,
    note: "Slightly softer transitions for skin, portraits & subtle gradients",
  },
  {
    kind: "amt",
    quality: "amt",
    file: "amt-s.onnx",
    label: "AMT-S",
    badge: "Motion",
    speedTag: "WebGPU",
    sizeMb: 12.3,
    note: "Handles large human motion, hands & heavy occlusions",
  },
  {
    kind: "lite",
    quality: "rife",
    file: "rife422lite.onnx",
    label: "RIFE 4.22 Lite",
    badge: "Fast",
    speedTag: "2× Fast",
    sizeMb: 19.6,
    note: "Lighter model for long clips or CPU-only laptops",
  },
];

export function qualityDisplayName(q: Quality): string {
  if (q === "dis") return "DIS Flow";
  return MODEL_CATALOG.find((m) => m.quality === q)?.label ?? "RIFE 4.26";
}

export function normalizeQuality(raw: unknown): Quality {
  if (raw === "rife426" || raw === "rife425" || raw === "amt" || raw === "rife" || raw === "dis") {
    return raw;
  }
  if (raw === "rife47") return "rife425";
  if (raw === "fast" || raw === "better" || raw === "dense") return "dis";
  return "rife426";
}

export function modelUrlFor(kind: RifeKind): string {
  const item = MODEL_CATALOG.find((m) => m.kind === kind) ?? MODEL_CATALOG[0]!;
  return `${MODELS_BASE}/${item.file}`;
}

export async function getCachedModelKinds(): Promise<Set<RifeKind>> {
  const cached = new Set<RifeKind>();
  if (typeof caches === "undefined") return cached;
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    for (const item of MODEL_CATALOG) {
      const hit = await cache.match(modelUrlFor(item.kind));
      if (hit?.ok) cached.add(item.kind);
    }
  } catch {
    /* ignore */
  }
  return cached;
}

export async function clearModelCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await caches.delete(MODEL_CACHE_NAME);
  } catch {
    /* ignore */
  }
}

export async function deleteCachedModel(kind: RifeKind): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    await cache.delete(modelUrlFor(kind));
  } catch {
    /* ignore */
  }
}

/** Pre-download a single ONNX model into Cache API with streaming progress (for offline readiness). */
export async function prefetchModel(
  kind: RifeKind,
  onProgress?: (loaded: number, total?: number) => void,
): Promise<boolean> {
  if (typeof caches === "undefined" || typeof fetch === "undefined") return false;
  const url = modelUrlFor(kind);
  const cache = await caches.open(MODEL_CACHE_NAME);
  const existing = await cache.match(url);
  if (existing?.ok) return true;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const total = Number(res.headers.get("content-length") || 0) || undefined;
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = await res.arrayBuffer();
    await cache.put(
      url,
      new Response(buf, {
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(buf.byteLength),
        },
      }),
    );
    onProgress?.(buf.byteLength, buf.byteLength);
    return true;
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(loaded, total);
    }
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  await cache.put(
    url,
    new Response(merged, {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(merged.byteLength),
      },
    }),
  );
  return true;
}
