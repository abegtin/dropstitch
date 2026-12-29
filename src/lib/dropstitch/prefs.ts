import { normalizeQuality } from "./model-cache";
import type {
  ActiveBackend,
  BlendStrength,
  ComputeBackendPref,
  DropRepairStyle,
  ExportCodec,
  ExportQuality,
  FilmstripSize,
  GuideMode,
  PlaybackSpeed,
  Quality,
  ReviewSpeed,
  ThemeMode,
  TimecodeFormat,
  UiMode,
} from "./types";

export interface ModelBenchmark {
  ms: number;
  backend: ActiveBackend;
  edge: number;
  updatedAt: number;
}

export interface UserPrefs {
  version: 1;
  uiMode: UiMode;
  theme: ThemeMode;
  quality: Quality;
  backendPref: ComputeBackendPref;
  nativeRes: boolean;
  ensemble: boolean;
  colorMatch: boolean;
  blendStrength: BlendStrength;
  dropStyle: DropRepairStyle;
  autoGate: boolean;
  skipAlreadyRepaired: boolean;
  exportQuality: ExportQuality;
  exportCodec: ExportCodec;
  deband: boolean;
  reviewSpeed: ReviewSpeed;
  fullRes: boolean;
  timecodeFormat: TimecodeFormat;
  playSpeed: PlaybackSpeed;
  guides: GuideMode;
  filmstripSize: FilmstripSize;
  chimeOnDone: boolean;
  wakeLockEnabled: boolean;
  bgWork: boolean;
  pipOn: boolean;
  benchmarks: Partial<Record<Quality, ModelBenchmark>>;
}

const PREFS_KEY = "dropstitch-prefs-v1";

export const DEFAULT_PREFS: UserPrefs = {
  version: 1,
  uiMode: "auto",
  theme: "light",
  quality: "rife426",
  backendPref: "auto",
  nativeRes: true,
  ensemble: true,
  colorMatch: true,
  blendStrength: 100,
  dropStyle: "insert",
  autoGate: true,
  skipAlreadyRepaired: true,
  exportQuality: "master",
  exportCodec: "auto",
  deband: false,
  reviewSpeed: 1,
  fullRes: true,
  timecodeFormat: "frames",
  playSpeed: 1,
  guides: "off",
  filmstripSize: "m",
  chimeOnDone: false,
  wakeLockEnabled: true,
  bgWork: true,
  pipOn: true,
  benchmarks: {},
};

export function loadPrefs(): UserPrefs {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_PREFS, benchmarks: {} };
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS, benchmarks: {} };
    const parsed = JSON.parse(raw) as Partial<UserPrefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      version: 1,
      quality: normalizeQuality(parsed.quality),
      benchmarks: parsed.benchmarks && typeof parsed.benchmarks === "object" ? parsed.benchmarks : {},
    };
  } catch {
    return { ...DEFAULT_PREFS, benchmarks: {} };
  }
}

export function savePrefs(patch: Partial<UserPrefs>): UserPrefs {
  const next: UserPrefs = {
    ...loadPrefs(),
    ...patch,
    version: 1,
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    }
  } catch {
    /* private mode / quota */
  }
  return next;
}

export function recordModelBenchmark(
  quality: Quality,
  ms: number,
  backend: ActiveBackend,
  edge: number,
): Partial<Record<Quality, ModelBenchmark>> {
  const cur = loadPrefs();
  const prev = cur.benchmarks[quality];
  // Exponential moving average so single outlier frames don't skew historical speed
  const smoothedMs =
    prev && prev.backend === backend && Math.abs(prev.edge - edge) < 200
      ? Math.round(prev.ms * 0.65 + ms * 0.35)
      : Math.round(ms);
  const benchmarks = {
    ...cur.benchmarks,
    [quality]: { ms: smoothedMs, backend, edge, updatedAt: Date.now() },
  };
  savePrefs({ benchmarks });
  return benchmarks;
}

export function resetPrefs(): UserPrefs {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(PREFS_KEY);
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_PREFS, benchmarks: {} };
}
