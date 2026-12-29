export type LogRow = { t: number; event: string; data?: unknown };

const KEY = "dropstitch-log";
const MAX = 500;
const listeners = new Set<(rows: LogRow[]) => void>();

let memRows: LogRow[] | null = null;
let flushTimer: number | null = null;

function read(): LogRow[] {
  if (memRows) return memRows;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    memRows = raw ? (JSON.parse(raw) as LogRow[]).slice(-MAX) : [];
  } catch {
    memRows = [];
  }
  return memRows;
}

function scheduleFlush() {
  if (flushTimer != null || typeof window === "undefined") return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    try {
      if (memRows) localStorage.setItem(KEY, JSON.stringify(memRows.slice(-MAX)));
    } catch {
      /* quota */
    }
  }, 300);
}

export function getLogs(): LogRow[] {
  return read();
}

export function onLogs(fn: (rows: LogRow[]) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function dlog(event: string, data?: unknown) {
  const row: LogRow = { t: Date.now(), event, data };
  const next = [...read(), row].slice(-MAX);
  memRows = next;
  scheduleFlush();
  for (const fn of listeners) fn(next);
  if (typeof console !== "undefined") console.info("[dropstitch]", event, data ?? "");
}

export function sessionLogPayload(extra?: Record<string, unknown>) {
  return {
    app: "dropstitch",
    v: 2,
    exportedAt: new Date().toISOString(),
    href: typeof location !== "undefined" ? location.href : "",
    ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
    crossOriginIsolated: typeof self !== "undefined" ? Boolean(self.crossOriginIsolated) : false,
    extra: extra ?? null,
    events: read(),
  };
}

export function sessionLogText(extra?: Record<string, unknown>) {
  return JSON.stringify(sessionLogPayload(extra), null, 2);
}

let hooksInstalled = false;

export function installCrashHooks() {
  if (typeof window === "undefined" || hooksInstalled) return;
  hooksInstalled = true;
  window.addEventListener("error", (e) => {
    dlog("window.error", { message: e.message, file: e.filename, line: e.lineno });
  });
  window.addEventListener("unhandledrejection", (e) => {
    dlog("unhandledrejection", { reason: String(e.reason) });
  });
  window.addEventListener("pagehide", () => dlog("pagehide", { vis: document.visibilityState }));
  window.addEventListener("freeze", () => dlog("freeze", {}));
  document.addEventListener("visibilitychange", () =>
    dlog("visibility", { state: document.visibilityState }),
  );
}
