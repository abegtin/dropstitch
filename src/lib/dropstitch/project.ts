import { normalizeQuality } from "./model-cache";
import type {
  BlendStrength,
  CadenceMode,
  CellNudge,
  ClipMeta,
  ComputeBackendPref,
  DropRepairStyle,
  ExportQuality,
  FreezeMode,
  JumpMarker,
  Quality,
  RepairMode,
  ScanPreset,
  TaskMode,
} from "./types";

export interface DropstitchProjectFile {
  schema: "dropstitch-project";
  version: 1;
  savedAt: string;
  clip: {
    name: string;
    width: number;
    height: number;
    fps: number;
    frameCount: number;
  };
  settings: {
    taskMode: TaskMode;
    freezeMode: FreezeMode;
    repairMode: RepairMode;
    quality: Quality;
    backendPref: ComputeBackendPref;
    threshold: number;
    cadence: CadenceMode;
    customPeriod: number;
    scanPreset: ScanPreset;
    skipSceneCuts: boolean;
    nativeRes: boolean;
    ensemble: boolean;
    midCount: number;
    blackCount: number;
    dropStyle?: DropRepairStyle;
    autoGate?: boolean;
    colorMatch: boolean;
    blendStrength: BlendStrength;
    exportQuality: ExportQuality;
    fullRes: boolean;
    muteAudio: boolean;
  };
  markers: JumpMarker[];
  scrub: { from: number; to: number } | null;
  cellNudges: Record<string, CellNudge>;
}

export function serializeProject(
  meta: ClipMeta,
  settings: DropstitchProjectFile["settings"],
  markers: JumpMarker[],
  scrub: { from: number; to: number } | null,
  cellNudges: Map<number, CellNudge>,
): string {
  const nudgeObj: Record<string, CellNudge> = {};
  for (const [k, v] of cellNudges.entries()) {
    if (v.dStart !== 0 || v.dEnd !== 0) nudgeObj[String(k)] = v;
  }
  const payload: DropstitchProjectFile = {
    schema: "dropstitch-project",
    version: 1,
    savedAt: new Date().toISOString(),
    clip: {
      name: meta.name,
      width: meta.width,
      height: meta.height,
      fps: meta.fps,
      frameCount: meta.frameCount,
    },
    settings,
    markers,
    scrub,
    cellNudges: nudgeObj,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProject(text: string): DropstitchProjectFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON file.");
  }
  if (!raw || typeof raw !== "object") throw new Error("Project file is empty.");
  const obj = raw as Partial<DropstitchProjectFile>;
  if (obj.schema !== "dropstitch-project" || obj.version !== 1 || !obj.settings) {
    throw new Error("Unrecognized file format — expected a Dropstitch project (.dropstitch.json).");
  }
  const markers: JumpMarker[] = Array.isArray(obj.markers)
    ? obj.markers
        .filter((m): m is JumpMarker => Boolean(m && typeof m.afterIndex === "number"))
        .map((m) => ({
          afterIndex: Math.max(0, Math.round(m.afterIndex)),
          score: Number(m.score) || 0,
          cadenceAligned: Boolean(m.cadenceAligned),
          kind: m.kind,
          midCountOverride:
            typeof m.midCountOverride === "number"
              ? Math.max(1, Math.min(4, Math.round(m.midCountOverride)))
              : undefined,
          review:
            m.review === "approved" || m.review === "flagged" ? m.review : "unreviewed",
        }))
    : [];

  return {
    schema: "dropstitch-project",
    version: 1,
    savedAt: typeof obj.savedAt === "string" ? obj.savedAt : new Date().toISOString(),
    clip: {
      name: obj.clip?.name || "clip",
      width: Number(obj.clip?.width) || 0,
      height: Number(obj.clip?.height) || 0,
      fps: Number(obj.clip?.fps) || 24,
      frameCount: Number(obj.clip?.frameCount) || 0,
    },
    settings: {
      ...obj.settings,
      quality: normalizeQuality(obj.settings.quality),
      dropStyle: obj.settings.dropStyle === "seam" ? "seam" : "insert",
      autoGate: typeof obj.settings.autoGate === "boolean" ? obj.settings.autoGate : true,
      blendStrength:
        obj.settings.blendStrength === 85 || obj.settings.blendStrength === 70
          ? obj.settings.blendStrength
          : 100,
    },
    markers,
    scrub:
      obj.scrub && typeof obj.scrub.from === "number" && typeof obj.scrub.to === "number"
        ? { from: obj.scrub.from, to: obj.scrub.to }
        : null,
    cellNudges: obj.cellNudges && typeof obj.cellNudges === "object" ? obj.cellNudges : {},
  };
}
