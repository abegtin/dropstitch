export type TimelineSlot =
  | { kind: "orig"; i: number }
  | { kind: "ins"; after: number; k: number }
  | { kind: "rep"; i: number };

export function buildTimelineSlots(
  frameCount: number,
  repaired: Map<number, { length: number }>,
  replaced?: Set<number>,
  removed?: Set<number>,
): { slots: TimelineSlot[]; inserted: number; replacedN: number; removedN: number } {
  const slots: TimelineSlot[] = [];
  let inserted = 0;
  for (let i = 0; i < frameCount; i++) {
    if (removed?.has(i)) continue;
    if (replaced?.has(i)) slots.push({ kind: "rep", i });
    else slots.push({ kind: "orig", i });
    const extra = repaired.get(i);
    if (extra) {
      for (let k = 0; k < extra.length; k++) {
        slots.push({ kind: "ins", after: i, k });
        inserted++;
      }
    }
  }
  return {
    slots,
    inserted,
    replacedN: replaced?.size ?? 0,
    removedN: removed?.size ?? 0,
  };
}
