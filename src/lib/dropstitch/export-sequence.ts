import { packZip, type ZipEntry } from "./zip-store";
import { yieldToUi } from "./engine";
import type { FrameFeeder } from "./export-mp4";

export type SequenceFormat = "jpeg" | "png";

function canvasToBlob(c: HTMLCanvasElement, format: SequenceFormat, quality = 0.94): Promise<Blob> {
  const mime = format === "png" ? "image/png" : "image/jpeg";
  return new Promise((resolve, reject) => {
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode frame."))),
      mime,
      format === "jpeg" ? quality : undefined,
    );
  });
}

export async function encodeStreamedSequence(
  feed: FrameFeeder,
  count: number,
  width: number,
  height: number,
  format: SequenceFormat,
  meta: {
    fps: number;
    inserts: number;
    replaced?: number;
    removed?: number;
    name: string;
    reportJson?: string;
  },
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const ext = format === "png" ? "png" : "jpg";
  const entries: ZipEntry[] = [];
  const pad = Math.max(5, String(count).length);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const scratch = document.createElement("canvas");

  let i = 0;
  await feed(async (draw) => {
    draw(ctx, scratch);
    const blob = await canvasToBlob(canvas, format);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const num = String(i + 1).padStart(pad, "0");
    entries.push({ name: `frames/frame_${num}.${ext}`, data: buf });
    i++;
    onProgress?.(i, count);
    if (i % 4 === 0) await yieldToUi();
  });

  const readme = [
    "Dropstitch v2 image sequence",
    `source: ${meta.name}`,
    `frames: ${count}`,
    `inserts: ${meta.inserts}`,
    `replaced: ${meta.replaced ?? 0}`,
    `removed: ${meta.removed ?? 0}`,
    `size: ${width}x${height}`,
    `fps: ${meta.fps}`,
    "",
    `Import frames/ as an image sequence at ${meta.fps} fps.`,
    "Numbering is 1-based in play order.",
    "",
  ].join("\n");
  entries.push({ name: "dropstitch.txt", data: new TextEncoder().encode(readme) });
  if (meta.reportJson) {
    entries.push({
      name: "dropstitch-report.json",
      data: new TextEncoder().encode(meta.reportJson),
    });
  }
  return packZip(entries);
}
