import { smpteTimecode } from "./format";
import type { ClientReviewLayout, ReviewSpeed } from "./types";

function putScratch(scratch: HTMLCanvasElement, img: ImageData) {
  if (scratch.width !== img.width || scratch.height !== img.height) {
    scratch.width = img.width;
    scratch.height = img.height;
  }
  scratch.getContext("2d")!.putImageData(img, 0, 0);
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fg: string,
  alignRight = false,
) {
  ctx.save();
  ctx.font =
    '600 17px "Public Sans", -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif';
  const m = ctx.measureText(text);
  const padX = 12;
  const boxW = m.width + padX * 2;
  const boxH = 30;
  const bx = alignRight ? x - boxW : x;
  ctx.fillStyle = "rgba(10, 11, 13, 0.78)";
  ctx.beginPath();
  ctx.roundRect(bx, y, boxW, boxH, 7);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, bx + padX, y + boxH / 2 + 0.5);
  ctx.restore();
}

/**
 * Render a presentation-ready Before / After client review frame onto target canvas:
 * - "wipe": smoothly sweeps a vertical divider across the frame with Before / After labels
 * - "sbs": clean side-by-side split with synchronized timecode badge
 * - Supports slow-motion playback tags (0.5x / 0.25x) so stutters are unmistakable in X/Reddit demos
 */
export function drawClientReviewFrame(
  ctx: CanvasRenderingContext2D,
  scratchA: HTMLCanvasElement,
  scratchB: HTMLCanvasElement,
  origImg: ImageData,
  repImg: ImageData,
  layout: ClientReviewLayout,
  progress01: number,
  width: number,
  height: number,
  frameIdx: number,
  fps: number,
  speed: ReviewSpeed = 1,
  showBranding = true,
) {
  putScratch(scratchA, origImg);
  putScratch(scratchB, repImg);
  ctx.fillStyle = "#0a0b0d";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (layout === "wipe") {
    // Smooth cosine sweep: 15% -> 85% -> 15% across clip duration
    const sweep = 0.5 - 0.35 * Math.cos(progress01 * Math.PI * 2);
    const cutX = Math.round(width * sweep);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cutX, height);
    ctx.clip();
    ctx.drawImage(scratchA, 0, 0, width, height);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(cutX, 0, width - cutX, height);
    ctx.clip();
    ctx.drawImage(scratchB, 0, 0, width, height);
    ctx.restore();

    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.fillRect(cutX - 1, 0, 2, height);

    drawBadge(ctx, "Before", 18, 18, "#f1f2f4");
    drawBadge(ctx, "After", width - 18, 18, "#7fe0ab", true);
  } else {
    const gap = 4;
    const halfW = Math.floor((width - gap) / 2);
    const scale = Math.min(halfW / origImg.width, height / origImg.height);
    const dw = Math.round(origImg.width * scale);
    const dh = Math.round(origImg.height * scale);
    const dy = Math.round((height - dh) / 2);
    const dxL = Math.round((halfW - dw) / 2);
    const dxR = halfW + gap + Math.round((halfW - dw) / 2);

    ctx.drawImage(scratchA, dxL, dy, dw, dh);
    ctx.drawImage(scratchB, dxR, dy, dw, dh);
    ctx.fillStyle = "rgba(241, 242, 244, 0.16)";
    ctx.fillRect(halfW, 0, gap, height);

    drawBadge(ctx, "Before", 18, 18, "#f1f2f4");
    drawBadge(ctx, "After", halfW + gap + 18, 18, "#7fe0ab");
  }

  const speedTag = speed < 1 ? ` · ${speed}× slow-mo` : "";
  drawBadge(
    ctx,
    `f${frameIdx} · ${smpteTimecode(frameIdx, fps)}${speedTag}`,
    18,
    height - 48,
    "#f1f2f4",
  );
  if (showBranding) {
    drawBadge(ctx, "Dropstitch · @begtinOji", width - 18, height - 48, "#c4c8d0", true);
  }
}
