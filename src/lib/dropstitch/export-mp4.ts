import {
  AudioBufferSource,
  AudioSampleSink,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  QUALITY_VERY_HIGH,
  VideoSample,
  VideoSampleSource,
  canEncodeAudio,
  canEncodeVideo,
  type Input,
} from "mediabunny";
import { applyTpdfDeband } from "./color";
import type { ClipColorSpace, ExportCodec, ExportQuality } from "./types";

export type AudioPadPlan = {
  input: Input;
  inserts: { afterIndex: number; count: number }[];
  fps: number;
};

export interface SupportedCodecs {
  avc: boolean;
  hevc: boolean;
  av1: boolean;
  vp9: boolean;
}

export interface ExportMp4Options {
  codec?: ExportCodec;
  deband?: boolean;
  colorSpace?: ClipColorSpace;
}

const codecSupportCache = new Map<string, SupportedCodecs>();

/**
 * Probe which MP4 video codecs this browser + OS can actually encode via WebCodecs.
 * macOS Safari/Chrome: H.264 + HEVC (H.265); Windows Chrome/Edge: H.264 + AV1 + VP9 (+ HEVC on modern GPUs);
 * Linux Chromium: VP9 + AV1 (+ H.264 if enabled).
 */
export async function probeSupportedExportCodecs(
  width = 1920,
  height = 1080,
): Promise<SupportedCodecs> {
  const evenW = Math.max(64, width - (width % 2));
  const evenH = Math.max(64, height - (height % 2));
  const key = `${evenW}x${evenH}`;
  const hit = codecSupportCache.get(key);
  if (hit) return hit;

  const check = async (c: "avc" | "hevc" | "av1" | "vp9") => {
    try {
      return Boolean(await canEncodeVideo(c, { width: evenW, height: evenH }));
    } catch {
      return false;
    }
  };

  const [avc, hevc, av1, vp9] = await Promise.all([
    check("avc"),
    check("hevc"),
    check("av1"),
    check("vp9"),
  ]);
  const res: SupportedCodecs = { avc, hevc, av1, vp9 };
  codecSupportCache.set(key, res);
  return res;
}

/**
 * Push-based frame producer so sequential 1-pass decoders (streamSampleFrames)
 * can feed the encoder directly onto its target canvas without extra copies or H.264 seeks.
 */
export type FrameFeeder = (
  emit: (draw: (ctx: CanvasRenderingContext2D, scratch: HTMLCanvasElement) => void) => Promise<void>,
) => Promise<void>;

export function drawImageScaled(
  img: ImageData,
  ctx: CanvasRenderingContext2D,
  scratch: HTMLCanvasElement,
  width: number,
  height: number,
) {
  if (img.width === width && img.height === height) {
    ctx.putImageData(img, 0, 0);
  } else {
    if (scratch.width !== img.width || scratch.height !== img.height) {
      scratch.width = img.width;
      scratch.height = img.height;
    }
    scratch.getContext("2d")!.putImageData(img, 0, 0);
    ctx.drawImage(scratch, 0, 0, width, height);
  }
}

export async function encodeStreamedMp4(
  feed: FrameFeeder,
  count: number,
  width: number,
  height: number,
  fps: number,
  onProgress?: (done: number, total: number) => void,
  audioPlan?: AudioPadPlan | null,
  exportQuality: ExportQuality = "master",
  opts: ExportMp4Options = {},
): Promise<{ blob: Blob; mime: string; hadAudio: boolean; codecUsed: string }> {
  if (count === 0) throw new Error("No frames to encode.");
  const evenW = width - (width % 2);
  const evenH = height - (height % 2);
  const rate = !Number.isFinite(fps) || fps < 8 || fps > 120 ? 24 : fps;

  const pref = opts.codec ?? "auto";
  const chain: ("avc" | "hevc" | "av1" | "vp9")[] =
    pref === "auto"
      ? ["avc", "vp9", "av1", "hevc"]
      : [pref, ...(["avc", "vp9", "av1", "hevc"] as const).filter((c) => c !== pref)];

  const errs: string[] = [];
  for (const codec of chain) {
    try {
      const res = await encodeMp4(
        feed,
        count,
        evenW,
        evenH,
        rate,
        onProgress,
        audioPlan,
        codec,
        exportQuality,
        Boolean(opts.deband),
        opts.colorSpace,
      );
      return { ...res, codecUsed: codec };
    } catch (e) {
      errs.push(`${codec}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  throw new Error(`Could not encode MP4 (${errs.slice(0, 3).join("; ")}).`);
}

export async function encodeFrameSource(
  getFrame: (index: number) => Promise<ImageData> | ImageData,
  count: number,
  width: number,
  height: number,
  fps: number,
  onProgress?: (done: number, total: number) => void,
  audioPlan?: AudioPadPlan | null,
  exportQuality: ExportQuality = "master",
  opts: ExportMp4Options = {},
): Promise<{ blob: Blob; mime: string; hadAudio: boolean; codecUsed: string }> {
  const evenW = width - (width % 2);
  const evenH = height - (height % 2);
  return encodeStreamedMp4(
    async (emit) => {
      for (let i = 0; i < count; i++) {
        const img = await getFrame(i);
        await emit((ctx, scratch) => drawImageScaled(img, ctx, scratch, evenW, evenH));
      }
    },
    count,
    evenW,
    evenH,
    fps,
    onProgress,
    audioPlan,
    exportQuality,
    opts,
  );
}

function concatBuffers(buffers: AudioBuffer[]): AudioBuffer {
  const ch = buffers[0]!.numberOfChannels;
  const rate = buffers[0]!.sampleRate;
  const length = Math.max(1, buffers.reduce((n, b) => n + b.length, 0));
  const ctx = new OfflineAudioContext(ch, length, rate);
  const out = ctx.createBuffer(ch, length, rate);
  let offset = 0;
  for (const b of buffers) {
    for (let c = 0; c < ch; c++) {
      out.getChannelData(c).set(b.getChannelData(Math.min(c, b.numberOfChannels - 1)), offset);
    }
    offset += b.length;
  }
  return out;
}

function applyEdgeRamp(channel: Float32Array, start: number, len: number, fadeIn: boolean) {
  const n = Math.min(len, channel.length - start);
  for (let i = 0; i < n; i++) {
    const g = fadeIn ? i / n : 1 - i / n;
    channel[start + i] = (channel[start + i] ?? 0) * g;
  }
}

function padSilence(
  buf: AudioBuffer,
  inserts: { afterIndex: number; count: number }[],
  fps: number,
): AudioBuffer {
  if (!inserts.length) return buf;
  const extra = Math.round(
    (inserts.reduce((n, i) => n + i.count, 0) / Math.max(fps, 1)) * buf.sampleRate,
  );
  if (extra <= 0) return buf;
  const ch = buf.numberOfChannels;
  const rate = buf.sampleRate;
  const ramp = Math.max(8, Math.round(rate * 0.002));
  const total = Math.max(1, buf.length + extra);
  const ctx = new OfflineAudioContext(ch, total, rate);
  const out = ctx.createBuffer(ch, total, rate);
  const sorted = [...inserts].sort((a, b) => a.afterIndex - b.afterIndex);
  let read = 0;
  let write = 0;
  for (const ins of sorted) {
    const cut = Math.min(buf.length, Math.max(read, Math.round(((ins.afterIndex + 1) / fps) * rate)));
    const n = cut - read;
    if (n > 0) {
      for (let c = 0; c < ch; c++) {
        const dst = out.getChannelData(c);
        dst.set(buf.getChannelData(c).subarray(read, cut), write);
        if (write > 0) applyEdgeRamp(dst, write, Math.min(ramp, n), true);
        applyEdgeRamp(dst, Math.max(write, write + n - ramp), Math.min(ramp, n), false);
      }
      write += n;
      read = cut;
    }
    write += Math.round((ins.count / fps) * rate);
  }
  if (read < buf.length) {
    const rem = buf.length - read;
    for (let c = 0; c < ch; c++) {
      const dst = out.getChannelData(c);
      dst.set(buf.getChannelData(c).subarray(read), write);
      if (write > 0) applyEdgeRamp(dst, write, Math.min(ramp, rem), true);
    }
  }
  return out;
}

async function buildPaddedAudio(plan: AudioPadPlan): Promise<AudioBuffer | null> {
  const track = await plan.input.getPrimaryAudioTrack();
  if (!track) return null;
  if (!(await track.canDecode())) return null;
  const sink = new AudioSampleSink(track);
  const buffers: AudioBuffer[] = [];
  for await (const sample of sink.samples()) {
    buffers.push(sample.toAudioBuffer());
    sample.close();
  }
  if (!buffers.length) return null;
  const joined = concatBuffers(buffers);
  return plan.inserts.length ? padSilence(joined, plan.inserts, plan.fps) : joined;
}

async function resampleAudio(
  buf: AudioBuffer,
  sampleRate: number,
  channels: number,
): Promise<AudioBuffer> {
  const ch = Math.max(1, Math.min(2, channels));
  if (buf.sampleRate === sampleRate && buf.numberOfChannels === ch) return buf;
  const length = Math.max(1, Math.round((buf.length * sampleRate) / buf.sampleRate));
  const ctx = new OfflineAudioContext(ch, length, sampleRate);
  const src = ctx.createBufferSource();
  if (buf.numberOfChannels === ch) {
    src.buffer = buf;
  } else {
    const mixed = ctx.createBuffer(ch, buf.length, buf.sampleRate);
    if (ch === 1) {
      const a = buf.getChannelData(0);
      const b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a;
      const o = mixed.getChannelData(0);
      for (let i = 0; i < buf.length; i++) o[i] = ((a[i] ?? 0) + (b[i] ?? 0)) * 0.5;
    } else {
      mixed.getChannelData(0).set(buf.getChannelData(0));
      mixed.getChannelData(1).set(buf.getChannelData(0));
    }
    src.buffer = mixed;
  }
  src.connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}

async function prepareAacBuffer(buf: AudioBuffer): Promise<AudioBuffer | null> {
  const channels = Math.max(1, Math.min(2, buf.numberOfChannels));
  const rates = [48000, 44100, buf.sampleRate].filter(
    (r, i, a) => r >= 8000 && r <= 96000 && a.indexOf(r) === i,
  );
  for (const quality of [QUALITY_HIGH, QUALITY_MEDIUM]) {
    for (const sampleRate of rates) {
      const ok = await canEncodeAudio("aac", { sampleRate, numberOfChannels: channels, quality });
      if (!ok) continue;
      try {
        return await resampleAudio(buf, sampleRate, channels);
      } catch {
        /* try next rate */
      }
    }
  }
  return null;
}

function normalizeColorSpaceInit(cs?: ClipColorSpace): VideoColorSpaceInit | undefined {
  if (!cs) return undefined;
  const primaries =
    cs.primaries === "bt709" || cs.primaries === "bt470bg" || cs.primaries === "smpte170m"
      ? cs.primaries
      : "bt709";
  const transfer =
    cs.transfer === "bt709" || cs.transfer === "smpte170m" || cs.transfer === "iec61966-2-1"
      ? cs.transfer
      : "bt709";
  const matrix =
    cs.matrix === "bt709" || cs.matrix === "bt470bg" || cs.matrix === "smpte170m"
      ? cs.matrix
      : "bt709";
  return {
    primaries,
    transfer,
    matrix,
    fullRange: typeof cs.fullRange === "boolean" ? cs.fullRange : false,
  };
}

async function encodeMp4(
  feed: FrameFeeder,
  count: number,
  width: number,
  height: number,
  fps: number,
  onProgress?: (done: number, total: number) => void,
  audioPlan?: AudioPadPlan | null,
  codec: "avc" | "hevc" | "av1" | "vp9" = "avc",
  exportQuality: ExportQuality = "master",
  deband = false,
  colorSpace?: ClipColorSpace,
): Promise<{ blob: Blob; mime: string; hadAudio: boolean }> {
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: deband })!;
  const scratch = document.createElement("canvas");
  const qualityObj =
    exportQuality === "master"
      ? QUALITY_VERY_HIGH
      : exportQuality === "high"
        ? QUALITY_HIGH
        : QUALITY_MEDIUM;

  const csInit = normalizeColorSpaceInit(colorSpace);
  const useTaggedSamples = Boolean(csInit);

  const sampleSource = useTaggedSamples
    ? new VideoSampleSource({
        codec,
        quality: qualityObj,
        keyFrameInterval: 2,
      })
    : null;
  const canvasSource = !useTaggedSamples
    ? new CanvasSource(canvas, {
        codec,
        quality: qualityObj,
        keyFrameInterval: 2,
      })
    : null;

  output.addVideoTrack(sampleSource ?? canvasSource!, {
    frameRate: fps,
    maximumPacketCount: count,
  });

  let audioSource: AudioBufferSource | null = null;
  let padded: AudioBuffer | null = null;
  if (audioPlan) {
    try {
      const raw = await buildPaddedAudio(audioPlan);
      padded = raw ? await prepareAacBuffer(raw) : null;
      if (padded) {
        audioSource = new AudioBufferSource({
          codec: "aac",
          quality: QUALITY_HIGH,
          transform: {
            sampleRate: padded.sampleRate,
            numberOfChannels: padded.numberOfChannels,
          },
        });
        output.addAudioTrack(audioSource);
      }
    } catch {
      audioSource = null;
      padded = null;
    }
  }

  try {
    await output.start();
  } catch {
    if (audioPlan) {
      return encodeMp4(
        feed,
        count,
        width,
        height,
        fps,
        onProgress,
        null,
        codec,
        exportQuality,
        deband,
        colorSpace,
      );
    }
    if (useTaggedSamples) {
      return encodeMp4(
        feed,
        count,
        width,
        height,
        fps,
        onProgress,
        audioPlan,
        codec,
        exportQuality,
        deband,
        undefined,
      );
    }
    throw new Error(`Video encoder (${codec}) failed to start.`);
  }

  const dt = 1 / fps;
  let i = 0;
  await feed(async (draw) => {
    draw(ctx, scratch);
    if (deband) {
      const img = ctx.getImageData(0, 0, width, height);
      const dithered = applyTpdfDeband(img.data, width, height, i, 1.0);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(dithered), width, height), 0, 0);
    }
    if (sampleSource) {
      const sample = new VideoSample(canvas, {
        timestamp: i * dt,
        duration: dt,
        colorSpace: csInit,
      });
      try {
        await sampleSource.add(sample);
      } finally {
        sample.close();
      }
    } else {
      await canvasSource!.add(i * dt, dt);
    }
    i++;
    onProgress?.(i, count);
  });

  (sampleSource ?? canvasSource!).close();
  let hadAudio = false;
  if (audioSource && padded) {
    try {
      await audioSource.add(padded);
      audioSource.close();
      hadAudio = true;
    } catch {
      try {
        audioSource.close();
      } catch {
        /* ignore */
      }
    }
  }
  await output.finalize();
  if (!target.buffer) throw new Error("Encoder produced an empty file.");
  return {
    blob: new Blob([target.buffer], { type: "video/mp4" }),
    mime: "video/mp4",
    hadAudio,
  };
}
