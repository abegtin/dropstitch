import type { ExportQuality, TimecodeFormat } from "./types";

export function timecode(frame: number, fps: number): string {
  const t = Math.max(0, frame) / Math.max(fps, 1);
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

export function smpteTimecode(frame: number, fps: number): string {
  const rate = Math.max(1, Math.round(fps));
  const f = Math.max(0, Math.round(frame));
  const ff = f % rate;
  const totalSec = Math.floor(f / rate);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}

export function formatTimecode(frame: number, fps: number, fmt: TimecodeFormat): string {
  const f = Math.max(0, Math.round(frame));
  if (fmt === "frames") return `f${f}`;
  if (fmt === "smpte") return smpteTimecode(f, fps);
  return `${(f / Math.max(fps, 1)).toFixed(2)}s`;
}

export function nextTimecodeFormat(cur: TimecodeFormat): TimecodeFormat {
  if (cur === "frames") return "smpte";
  if (cur === "smpte") return "seconds";
  return "frames";
}

/** Parse a frame number ("142" or "f142"), seconds ("5.5s"), or SMPTE ("00:00:05:12" / "0:05.50"). */
export function parseFrameOrTimecode(raw: string, fps: number, maxFrame: number): number | null {
  const s = raw.trim();
  if (!s) return null;
  const clamp = (n: number) => Math.max(0, Math.min(maxFrame, Math.round(n)));

  // Pure frame index: "142" or "f142"
  const fMatch = /^f?(\d+)$/i.exec(s);
  if (fMatch) return clamp(Number(fMatch[1]));

  // Seconds: "5.2s" or "5.2"
  const secMatch = /^(\d+(?:\.\d+)?)s?$/i.exec(s);
  if (secMatch) return clamp(Number(secMatch[1]) * Math.max(1, fps));

  // SMPTE HH:MM:SS:FF or MM:SS:FF
  const smpte = /^(\d+):(\d+):(\d+)(?::(\d+))?$/.exec(s);
  if (smpte) {
    const rate = Math.max(1, Math.round(fps));
    if (smpte[4] !== undefined) {
      const hh = Number(smpte[1]);
      const mm = Number(smpte[2]);
      const ss = Number(smpte[3]);
      const ff = Number(smpte[4]);
      return clamp((hh * 3600 + mm * 60 + ss) * rate + ff);
    }
    const mm = Number(smpte[1]);
    const ss = Number(smpte[2]);
    const ff = Number(smpte[3]);
    return clamp((mm * 60 + ss) * rate + ff);
  }

  // MM:SS.xx
  const mmss = /^(\d+):(\d+(?:\.\d+)?)$/.exec(s);
  if (mmss) {
    const secs = Number(mmss[1]) * 60 + Number(mmss[2]);
    return clamp(secs * Math.max(1, fps));
  }

  return null;
}

export function durationLabel(frames: number, fps: number): string {
  const t = frames / Math.max(fps, 1);
  return t >= 60 ? timecode(frames, fps) : `${t.toFixed(2)}s`;
}

/** Conservative pre-export bitrate and size estimate for Mediabunny H.264 presets. */
export function estimateMp4Output(
  width: number,
  height: number,
  frames: number,
  fps: number,
  quality: ExportQuality,
): { mbps: number; mb: number } {
  const pxScale = (Math.max(1, width) * Math.max(1, height)) / (1920 * 1080);
  const fpsScale = Math.max(0.5, fps / 30);
  const baseMbps = quality === "master" ? 24 : quality === "high" ? 12 : 6;
  const mbps = Math.max(1.5, baseMbps * Math.pow(pxScale, 0.85) * Math.pow(fpsScale, 0.7));
  const durationSec = Math.max(0.1, frames / Math.max(1, fps));
  const mb = (mbps * durationSec) / 8;
  return { mbps: Number(mbps.toFixed(1)), mb: Number(mb.toFixed(1)) };
}
