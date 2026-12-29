import { dlog } from "./debug-log";

type Dip = {
  requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
};

function dip(): Dip | null {
  const api = (window as Window & { documentPictureInPicture?: Dip }).documentPictureInPicture;
  return api ?? null;
}

interface PipPalette {
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  subtle: string;
  border: string;
  track: string;
  bar: string;
  tileBg: string;
  tileBorder: string;
}

function activePipPalette(): PipPalette {
  const isDark =
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
  if (isDark) {
    return {
      bg: "#101113",
      surface: "#16171a",
      fg: "#f1f2f4",
      muted: "#a6abb6",
      subtle: "#9197a4",
      border: "rgba(241, 242, 244, 0.12)",
      track: "#212327",
      bar: "#f1f2f4",
      tileBg: "#101113",
      tileBorder: "rgba(241, 242, 244, 0.18)",
    };
  }
  return {
    bg: "#f3f4f6",
    surface: "#ffffff",
    fg: "#111214",
    muted: "#555961",
    subtle: "#60656f",
    border: "rgba(17, 18, 20, 0.1)",
    track: "#eaecf0",
    bar: "#111214",
    tileBg: "#f3f4f6",
    tileBorder: "rgba(17, 18, 20, 0.16)",
  };
}

let pipWin: Window | null = null;
let videoEl: HTMLVideoElement | null = null;
let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let lastState = { status: "Working…", progress: 0, extra: "Keep this window visible" };

function buildPipCss(p: PipPalette): string {
  return `
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      height: 100%;
      background: ${p.bg};
      color: ${p.fg};
      font-family: "Public Sans", -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif;
      font-variant-numeric: tabular-nums;
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
    }
    .wrap {
      display: flex;
      flex-direction: column;
      justify-content: center;
      min-height: 100%;
      padding: 6px 8px;
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 12px 11px;
      border-radius: 10px;
      border: 1px solid ${p.border};
      background: ${p.surface};
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12.5px;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: ${p.fg};
    }
    .icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border-radius: 6px;
      border: 1px solid ${p.tileBorder};
      background: ${p.tileBg};
      color: ${p.fg};
      flex-shrink: 0;
    }
    .pct {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: ${p.fg};
    }
    .meta {
      display: flex;
      flex-direction: column;
      gap: 2px;
      border-top: 1px solid ${p.border};
      padding-top: 8px;
    }
    .status {
      font-size: 12px;
      font-weight: 500;
      line-height: 1.3;
      color: ${p.fg};
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .extra {
      font-size: 11px;
      line-height: 1.3;
      color: ${p.subtle};
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .track {
      height: 6px;
      background: ${p.track};
      border-radius: 999px;
      overflow: hidden;
    }
    #pip-bar {
      height: 100%;
      width: 0;
      border-radius: 999px;
      background: ${p.bar};
      transition: width 160ms ease;
    }
  `;
}

function paintCanvas(status: string, progress: number, extra: string) {
  if (!ctx || !canvas) return;
  const p = activePipPalette();
  const w = canvas.width;
  const h = canvas.height;
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);

  // Inner compact studio card
  ctx.fillStyle = p.surface;
  ctx.beginPath();
  ctx.roundRect(14, 14, w - 28, h - 28, 18);
  ctx.fill();
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Brand title & bold tabular percentage
  ctx.fillStyle = p.fg;
  ctx.font = '600 24px "Public Sans", -apple-system, system-ui, sans-serif';
  ctx.fillText("Dropstitch", 36, 54);

  ctx.font = '600 28px "Public Sans", -apple-system, system-ui, sans-serif';
  const pctText = `${pct}%`;
  const pctW = ctx.measureText(pctText).width;
  ctx.fillText(pctText, w - 36 - pctW, 56);

  // Hairline divider
  ctx.fillStyle = p.border;
  ctx.fillRect(36, 70, w - 72, 1.5);

  // Status line
  ctx.fillStyle = p.fg;
  ctx.font = '500 22px "Public Sans", -apple-system, system-ui, sans-serif';
  const line = status.length > 48 ? status.slice(0, 47) + "…" : status;
  ctx.fillText(line, 36, 102);

  // Extra subtitle
  ctx.fillStyle = p.subtle;
  ctx.font = '400 18px "Public Sans", -apple-system, system-ui, sans-serif';
  ctx.fillText(extra || "Keep this window visible", 36, 128);

  // Rounded monochrome progress bar
  const x = 36;
  const y = 144;
  const bw = w - 72;
  const bh = 12;
  const r = 6;
  ctx.fillStyle = p.track;
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, r);
  ctx.fill();

  const fillW = Math.max(0, Math.min(1, progress)) * bw;
  if (fillW > 0) {
    ctx.fillStyle = p.bar;
    ctx.beginPath();
    ctx.roundRect(x, y, Math.max(bh, fillW), bh, r);
    ctx.fill();
  }
}

function paintDoc(status: string, progress: number, extra: string) {
  if (!pipWin || pipWin.closed) return;
  const doc = pipWin.document;
  const st = doc.getElementById("pip-status");
  const bar = doc.getElementById("pip-bar");
  const pct = doc.getElementById("pip-pct");
  const ex = doc.getElementById("pip-extra");
  const pctNum = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  if (st) st.textContent = status;
  if (ex) ex.textContent = extra;
  if (bar) bar.style.width = `${pctNum}%`;
  if (pct) pct.textContent = `${pctNum}%`;
}

export function syncProgressPipTheme() {
  if (pipWin && !pipWin.closed) {
    const style = pipWin.document.getElementById("pip-style");
    if (style) style.textContent = buildPipCss(activePipPalette());
  }
  if (ctx && canvas) {
    paintCanvas(lastState.status, lastState.progress, lastState.extra);
  }
}

export function pipSupported(): boolean {
  return Boolean(dip()?.requestWindow) || Boolean(document.pictureInPictureEnabled);
}

export function pipOpen(): boolean {
  return Boolean((pipWin && !pipWin.closed) || document.pictureInPictureElement);
}

export function updateProgressPip(status: string, progress: number, extra = "") {
  lastState = { status, progress, extra };
  paintDoc(status, progress, extra);
  paintCanvas(status, progress, extra);
}

export async function closeProgressPip() {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
  } catch {
    /* ignore */
  }
  try {
    pipWin?.close();
  } catch {
    /* ignore */
  }
  pipWin = null;
  if (videoEl) {
    videoEl.pause();
    videoEl.remove();
    videoEl = null;
  }
  canvas = null;
  ctx = null;
}

const SCISSORS_SVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/></svg>`;

export async function openProgressPip(): Promise<boolean> {
  if (pipOpen()) return true;
  const api = dip();
  if (api?.requestWindow) {
    try {
      // macOS Chrome includes its ~56px Document PiP titlebar inside requested height;
      // request 176px outer height (~120px inner) then self-fit once rendered.
      const w = await api.requestWindow({ width: 356, height: 176 });
      pipWin = w;
      w.document.title = "Dropstitch";
      const style = w.document.createElement("style");
      style.id = "pip-style";
      style.textContent = buildPipCss(activePipPalette());
      w.document.head.appendChild(style);
      w.document.body.innerHTML = `
        <div class="wrap">
          <div class="card">
            <div class="head">
              <div class="brand">
                <span class="icon">${SCISSORS_SVG}</span>
                <span>Dropstitch</span>
              </div>
              <div class="pct" id="pip-pct">0%</div>
            </div>
            <div class="meta">
              <div class="status" id="pip-status">Working…</div>
              <div class="extra" id="pip-extra">Keep this window visible</div>
            </div>
            <div class="track"><div id="pip-bar"></div></div>
          </div>
        </div>`;
      w.requestAnimationFrame(() => {
        try {
          if (w.closed) return;
          const cardEl = w.document.querySelector(".card") as HTMLElement | null;
          if (!cardEl) return;
          const desiredInnerH = Math.ceil(cardEl.getBoundingClientRect().height) + 14;
          const delta = desiredInnerH - w.innerHeight;
          if (Math.abs(delta) > 4 && typeof w.resizeBy === "function") {
            w.resizeBy(0, delta);
          }
        } catch {
          /* resizeBy may be blocked by some browsers */
        }
      });
      w.addEventListener("pagehide", () => {
        if (pipWin === w) pipWin = null;
      });
      dlog("pip.doc");
      return true;
    } catch (e) {
      dlog("pip.doc.fail", { message: e instanceof Error ? e.message : String(e) });
    }
  }

  if (!document.pictureInPictureEnabled) {
    dlog("pip.unsupported");
    return false;
  }
  try {
    canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 182;
    ctx = canvas.getContext("2d");
    paintCanvas("Working…", 0, "Keep this window visible");
    const stream = canvas.captureStream(8);
    videoEl = document.createElement("video");
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.srcObject = stream;
    videoEl.setAttribute("playsinline", "");
    videoEl.style.cssText =
      "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
    document.body.appendChild(videoEl);
    await videoEl.play();
    await videoEl.requestPictureInPicture();
    videoEl.addEventListener("leavepictureinpicture", () => {
      videoEl?.remove();
      videoEl = null;
      canvas = null;
      ctx = null;
    });
    dlog("pip.video");
    return true;
  } catch (e) {
    dlog("pip.video.fail", { message: e instanceof Error ? e.message : String(e) });
    videoEl?.remove();
    videoEl = null;
    canvas = null;
    ctx = null;
    return false;
  }
}
