export interface FreezeFillStep {
  /** 0-based index into run.extras (0..n-1). */
  index: number;
  /** Anchor index: -1 = run.keep (start frame a), n = run.next (end frame b), or an earlier step's index. */
  left: number;
  /** Anchor index: -1 = run.keep (start frame a), n = run.next (end frame b), or an earlier step's index. */
  right: number;
  /** Interpolation fraction in (0, 1) between left and right anchors. */
  t: number;
  /** Synthesis generation (1 = direct from original frames, 2+ = subdivided via an intermediate anchor). */
  generation: number;
}

/**
 * Adaptive freeze-hold synthesis planner:
 * - Short holds (n <= 3 frozen frames, span <= 4): single-pass direct interpolation from the original
 *   bracketing frames (generation 1) — maximizes sharpness and avoids recursive double-blur.
 * - Long holds (n >= 4 frozen frames, span >= 5): binary subdivision near t ≈ 0.5 until sub-spans
 *   are <= 4 frames, then direct fill inside each sub-span — prevents optical-flow saturation and
 *   half-speed stalls across wide gaps while capping recursion depth to <= 2 generations for up to 7f holds.
 */
export function planFreezeFillOrder(n: number): FreezeFillStep[] {
  if (n <= 0) return [];
  const steps: FreezeFillStep[] = [];

  const fillSpan = (lo: number, hi: number, gen: number) => {
    const count = hi - lo - 1;
    if (count <= 0) return;
    if (count <= 3) {
      for (let offset = 1; offset <= count; offset++) {
        steps.push({
          index: lo + offset,
          left: lo,
          right: hi,
          t: offset / (count + 1),
          generation: gen,
        });
      }
      return;
    }
    const mid = Math.floor((lo + hi) / 2);
    steps.push({
      index: mid,
      left: lo,
      right: hi,
      t: (mid - lo) / (hi - lo),
      generation: gen,
    });
    fillSpan(lo, mid, gen + 1);
    fillSpan(mid, hi, gen + 1);
  };

  fillSpan(-1, n, 1);
  return steps;
}
