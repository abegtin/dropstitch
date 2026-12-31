import { normalizeQuality } from "./model-cache";
import type {
  CadenceMode,
  ClipMeta,
  ComputeBackendPref,
  DropRepairStyle,
  FreezeMode,
  JumpMarker,
  Quality,
  RepairMode,
  ScanPreset,
  TaskMode,
} from "./types";

export type SessionSnap = {
  meta: ClipMeta;
  markers: JumpMarker[];
  selected: number;
  threshold: number;
  cadence: CadenceMode;
  customPeriod: number;
  quality: Quality;
  repairMode: RepairMode;
  blackCount: number;
  colorMatch: boolean;
  fullRes: boolean;
  nativeRes?: boolean;
  ensemble?: boolean;
  midCount?: number;
  scanPreset?: ScanPreset;
  taskMode?: TaskMode;
  freezeMode?: FreezeMode;
  dropStyle?: DropRepairStyle;
  autoGate?: boolean;
  skipSceneCuts?: boolean;
  backendPref?: ComputeBackendPref;
};

const KEY = "dropstitch-snap-v2";

export function writeSnap(snap: SessionSnap) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(snap));
  } catch {
    /* ignore */
  }
}

export function readSnap(): SessionSnap | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionSnap;
    if (parsed) {
      parsed.quality = normalizeQuality(parsed.quality);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSnap() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
