/** Safe Screen Wake Lock API wrapper so long repairs/exports don't sleep the laptop. */
let activeSentinel: { release: () => Promise<void> } | null = null;

export function wakeLockSupported(): boolean {
  return typeof navigator !== "undefined" && "wakeLock" in navigator;
}

export async function acquireWakeLock(): Promise<boolean> {
  if (!wakeLockSupported() || activeSentinel) return Boolean(activeSentinel);
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    activeSentinel = (await nav.wakeLock?.request("screen")) ?? null;
    return Boolean(activeSentinel);
  } catch {
    activeSentinel = null;
    return false;
  }
}

export async function releaseWakeLock(): Promise<void> {
  const s = activeSentinel;
  activeSentinel = null;
  if (!s) return;
  try {
    await s.release();
  } catch {
    /* ignore */
  }
}
