import { smpteTimecode } from "./format";
import { qualityDisplayName } from "./model-cache";
import type {
  ClipMeta,
  JumpMarker,
  PostRepairQa,
  Quality,
  SceneCut,
  TaskMode,
} from "./types";

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function resolveColor(kind?: JumpMarker["kind"] | "cut"): string {
  if (kind === "freeze") return "Cyan";
  if (kind === "cadence") return "Yellow";
  if (kind === "cut") return "Cream";
  return "Red";
}

function markerName(kind?: JumpMarker["kind"] | "cut", frame = 0): string {
  if (kind === "freeze") return `Freeze f${frame}`;
  if (kind === "cadence") return `Cadence hitch f${frame}`;
  if (kind === "cut") return `Scene cut f${frame}`;
  return `Dropped frame f${frame}`;
}

/**
 * DaVinci Resolve Timeline Markers CSV (Import Timeline Markers from EDL / CSV).
 */
export function buildDaVinciResolveCsv(
  meta: ClipMeta,
  markers: JumpMarker[],
  sceneCuts: SceneCut[],
  fps = meta.fps,
): string {
  const header = ["#", "Record In", "Record Out", "Color", "Name", "Notes"].join(",");
  const rows: string[] = [header];

  const items: { frame: number; kind: JumpMarker["kind"] | "cut"; note: string }[] = [
    ...markers.map((m) => ({
      frame: m.afterIndex,
      kind: (m.kind ?? "drop") as JumpMarker["kind"] | "cut",
      note: `Score ${m.score.toFixed(2)}${m.cadenceAligned ? " · cadence-aligned" : ""}${
        m.review === "approved" ? " · approved" : m.review === "flagged" ? " · flagged" : ""
      }`,
    })),
    ...sceneCuts.map((c) => ({
      frame: c.afterIndex,
      kind: "cut" as const,
      note: `Hard edit · NCC ${c.ncc.toFixed(2)}`,
    })),
  ].sort((a, b) => a.frame - b.frame);

  items.forEach((item, idx) => {
    const tcIn = smpteTimecode(item.frame, fps);
    const tcOut = smpteTimecode(item.frame + 1, fps);
    rows.push(
      [
        idx + 1,
        tcIn,
        tcOut,
        resolveColor(item.kind),
        markerName(item.kind, item.frame),
        item.note,
      ]
        .map(csvCell)
        .join(","),
    );
  });

  return rows.join("\n") + "\n";
}

/**
 * Standard CMX 3600 EDL with * LOC: marker records compatible with DaVinci Resolve,
 * Premiere Pro, Avid Media Composer, and Nuke Studio.
 */
export function buildCmx3600Edl(
  meta: ClipMeta,
  markers: JumpMarker[],
  sceneCuts: SceneCut[],
  fps = meta.fps,
): string {
  const title = meta.name.replace(/\.[^.]+$/, "").toUpperCase().slice(0, 48);
  const lines: string[] = [`TITLE: ${title}`, "FCM: NON-DROP FRAME", ""];

  const items: { frame: number; kind: JumpMarker["kind"] | "cut"; label: string }[] = [
    ...markers.map((m) => ({
      frame: m.afterIndex,
      kind: (m.kind ?? "drop") as JumpMarker["kind"] | "cut",
      label: `${markerName(m.kind, m.afterIndex)} (score ${m.score.toFixed(2)})`,
    })),
    ...sceneCuts.map((c) => ({
      frame: c.afterIndex,
      kind: "cut" as const,
      label: `Scene cut f${c.afterIndex} (NCC ${c.ncc.toFixed(2)})`,
    })),
  ].sort((a, b) => a.frame - b.frame);

  items.forEach((item, idx) => {
    const num = String(idx + 1).padStart(3, "0");
    const tcIn = smpteTimecode(item.frame, fps);
    const tcOut = smpteTimecode(item.frame + 1, fps);
    const color = resolveColor(item.kind).toUpperCase();
    lines.push(`${num}  001      V     C        ${tcIn} ${tcOut} ${tcIn} ${tcOut}`);
    lines.push(`* FROM CLIP NAME: ${meta.name}`);
    lines.push(`* LOC: ${tcIn} ${color} ${item.label}`);
    lines.push("");
  });

  return lines.join("\n");
}

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Final Cut Pro 7 / Premiere Pro XMEML v4 marker sidecar (.xml).
 */
export function buildFcpXmlMarkers(
  meta: ClipMeta,
  markers: JumpMarker[],
  sceneCuts: SceneCut[],
  fps = meta.fps,
): string {
  const timebase = Math.max(1, Math.round(fps));
  const ntsc = Math.abs(fps - 23.976) < 0.02 || Math.abs(fps - 29.97) < 0.02 || Math.abs(fps - 59.94) < 0.02;

  const items: { frame: number; name: string; comment: string }[] = [
    ...markers.map((m) => ({
      frame: m.afterIndex,
      name: markerName(m.kind, m.afterIndex),
      comment: `Dropstitch ${m.kind ?? "drop"} · score ${m.score.toFixed(2)}`,
    })),
    ...sceneCuts.map((c) => ({
      frame: c.afterIndex,
      name: `Scene cut f${c.afterIndex}`,
      comment: `Hard edit · NCC ${c.ncc.toFixed(2)}`,
    })),
  ].sort((a, b) => a.frame - b.frame);

  const markerXml = items
    .map(
      (it) =>
        `        <marker>\n` +
        `          <name>${xmlEsc(it.name)}</name>\n` +
        `          <comment>${xmlEsc(it.comment)}</comment>\n` +
        `          <in>${it.frame}</in>\n` +
        `          <out>${it.frame + 1}</out>\n` +
        `        </marker>`,
    )
    .join("\n");

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<xmeml version="4">`,
    `  <clip id="dropstitch-clip">`,
    `    <name>${xmlEsc(meta.name)}</name>`,
    `    <duration>${meta.frameCount}</duration>`,
    `    <rate>`,
    `      <timebase>${timebase}</timebase>`,
    `      <ntsc>${ntsc ? "TRUE" : "FALSE"}</ntsc>`,
    `    </rate>`,
    markerXml,
    `  </clip>`,
    `</xmeml>`,
    "",
  ].join("\n");
}

/**
 * Clean Markdown QA summary table for pasting directly into Telegram / Slack / client reviews.
 */
export function buildQaMarkdown(opts: {
  meta: ClipMeta;
  taskMode: TaskMode;
  quality: Quality;
  markerCount: number;
  repairedCount: number;
  sceneCutCount: number;
  qa: PostRepairQa | null;
}): string {
  const { meta, taskMode, quality, markerCount, repairedCount, sceneCutCount, qa } = opts;
  const rows = [
    ["Clip", `\`${meta.name}\` (${meta.width}×${meta.height} · ${meta.frameCount}f @ ${meta.fps} fps)`],
    ["Mode & Model", `${taskMode} · ${qualityDisplayName(quality)}`],
    ["Marks / Repaired", `${markerCount} marks · ${repairedCount} repaired frames · ${sceneCutCount} cuts guarded`],
  ];
  if (qa) {
    if (qa.verdict) {
      const badge =
        qa.verdict === "clean"
          ? "**CLEAN ✓**"
          : qa.verdict === "improved"
            ? "**IMPROVED ✓**"
            : qa.verdict === "warning"
              ? "**WARNING ⚠**"
              : "UNCHANGED";
      rows.push(["Re-Diagnosis Verdict", badge]);
    }
    rows.push(["Motion CV", `\`${qa.beforeCv.toFixed(2)}\` → **\`${qa.afterCv.toFixed(2)}\`**`]);
    rows.push(["Peak Step", `\`${qa.beforePeak.toFixed(2)}×\` → **\`${qa.afterPeak.toFixed(2)}×\`**`]);
    if (qa.p90Before != null && qa.p90After != null) {
      rows.push(["p90 Unevenness", `\`${qa.p90Before.toFixed(2)}×\` → **\`${qa.p90After.toFixed(2)}×\`**`]);
    }
    if (qa.thirdHitchBefore != null && qa.thirdHitchAfter != null) {
      rows.push(["3rd-Largest Hitch", `\`${qa.thirdHitchBefore.toFixed(2)}×\` → **\`${qa.thirdHitchAfter.toFixed(2)}×\`**`]);
    }
    if (qa.avgSharpRatio != null) {
      rows.push([
        "Avg Sharpness",
        `**\`${qa.avgSharpRatio.toFixed(2)}×\`**${qa.softCount ? ` (${qa.softCount} soft warning)` : " ✓"}`,
      ]);
    }
    if (qa.avgSsim != null) {
      rows.push(["Avg SSIM", `**\`${qa.avgSsim.toFixed(3)}\`**`]);
    }
    if (qa.gatedCount || qa.ghostCount) {
      rows.push([
        "Post-Gate / Ghost Guard",
        `${qa.gatedCount ?? 0} rolled back · ${qa.ghostCount ?? 0} ghosting warning`,
      ]);
    }
  }
  return [
    `### Dropstitch QA Report`,
    `| Metric | Value |`,
    `| :--- | :--- |`,
    ...rows.map(([k, v]) => `| ${k} | ${v} |`),
  ].join("\n");
}
