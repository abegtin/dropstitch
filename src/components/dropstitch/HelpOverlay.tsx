import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const SECTIONS: { title: string; keys?: boolean; rows: { k: string; v: string }[] }[] = [
  {
    title: "Workflow & Drag-and-Drop",
    rows: [
      {
        k: "Drag & Drop",
        v: "Drop 1 video anywhere to open and auto-triage in Repair. Drop 2 videos to open Compare A/B Wipe. While a clip is open, drop onto the right half to compare it against the active clip.",
      },
      {
        k: "⌘V Paste",
        v: "Paste a copied video file straight from Finder or OS clipboard into Repair or Compare.",
      },
      {
        k: "⌘K Palette",
        v: "Open the Command Palette to jump to any view mode, model, theme, NLE export, or tool by typing.",
      },
      {
        k: "Render Takes",
        v: "Save multiple runs as Takes (previous model is auto-saved when switching), promote any Take back to Current, or wipe Take A directly against Take B.",
      },
      {
        k: "NLE Exports",
        v: "Export DaVinci Resolve Markers (.csv), CMX 3600 EDL (.edl), Premiere/FCP XML (.xml), Client Review Wipe/Side MP4, or .dropstitch.json project files.",
      },
    ],
  },
  {
    title: "Curated models",
    rows: [
      {
        k: "RIFE 4.26",
        v: "Default all-rounder. Sharpest on fine textures, foliage, vehicles, and architecture.",
      },
      {
        k: "RIFE 4.25",
        v: "Slightly softer natural transitions for faces, skin, and smooth gradients.",
      },
      {
        k: "AMT-S",
        v: "Best on large human motion, hands, and heavy occlusions (WebGPU recommended).",
      },
      {
        k: "RIFE 4.22 Lite",
        v: "Lighter, faster model for long clips or CPU-only laptops.",
      },
      {
        k: "DIS Flow",
        v: "0 MB instant optical-flow fallback with zero download required.",
      },
    ],
  },
  {
    title: "Playback & Navigation",
    keys: true,
    rows: [
      { k: "Space", v: "Play / stop entire clip (or active In–Out selection)." },
      { k: "J / K / L", v: "Jump loop around mark (±8f) / Stop / Play (tap L again for 2×)." },
      { k: "[ / ] / X", v: "Set In point / Set Out point / Clear selection range." },
      { k: ", / .", v: "Step back / forward 1 frame (Shift for 5 frames)." },
      { k: "Home / End", v: "Jump to first / last frame." },
      { k: "G / C", v: "Go to exact frame or timecode / Copy current timecode." },
      { k: "← / → / N", v: "Prev / next mark · N / Shift+N jumps to next / prev soft-warning frame." },
    ],
  },
  {
    title: "Monitor & Editing",
    keys: true,
    rows: [
      { k: "B", v: "Flip A ↔ B live — works during playback." },
      { k: "W / V", v: "Split Wipe view / toggle Vertical vs Horizontal wipe." },
      { k: "S / O / D / F", v: "Side-by-Side / Onion 50% / Diff heatmap / Single view." },
      { k: "P / ⇧F / H", v: "Pixel RGB-Luma Loupe / Fullscreen monitor / Focus mode (hide sidebar)." },
      { k: "M / A / ⌫", v: "Toggle mark at playhead / Add mark / Remove selected mark." },
      { k: "⌘Z / ⌘⇧Z", v: "Undo / Redo mark edits (up to 50 steps)." },
      { k: "I / E / ?", v: "Fix all / Encode MP4 / toggle this reference." },
    ],
  },
];

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return SECTIONS;
    return SECTIONS.map((s) => ({
      ...s,
      rows: s.rows.filter(
        (r) => r.k.toLowerCase().includes(term) || r.v.toLowerCase().includes(term),
      ),
    })).filter((s) => s.rows.length > 0);
  }, [q]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-[var(--ds-scrim)] p-4 pt-12 backdrop-blur-[4px] sm:p-8 sm:pt-14"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dropstitch-help"
        className="relative flex max-h-[84dvh] w-full max-w-2xl flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border-strong bg-surface shadow-[var(--ds-modal-shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 id="dropstitch-help" className="text-[16px] font-semibold tracking-[-0.02em] text-fg">
              Reference &amp; Shortcuts
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              100% local frame-accurate stutter repair and A/B wipe reviewer.
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close help">
            <X className="size-4" />
          </Button>
        </div>

        {/* Search */}
        <div className="shrink-0 border-b border-border bg-[var(--ds-well)] px-5 py-3">
          <div className="flex h-9 items-center gap-2 rounded-[var(--radius-sm)] border border-border-strong bg-surface px-3">
            <Search className="size-3.5 shrink-0 text-subtle" />
            <input
              ref={searchRef}
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filter shortcuts, models, or export formats…"
              className="w-full bg-transparent text-xs text-fg placeholder:text-subtle focus:outline-none"
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-subtle">No matching entries.</p>
          ) : (
            filtered.map((s) => (
              <section key={s.title}>
                <p className="mb-2 text-xs font-medium text-subtle">{s.title}</p>
                <dl className="divide-y divide-border overflow-hidden rounded-[var(--radius-md)] border border-border bg-bg/50">
                  {s.rows.map((r) => (
                    <div
                      key={r.k}
                      className="grid grid-cols-[7.5rem_1fr] items-baseline gap-3 px-3.5 py-2.5 sm:grid-cols-[8.5rem_1fr]"
                    >
                      <dt className="text-xs font-medium text-fg">
                        {s.keys || r.k.startsWith("⌘") ? (
                          <kbd className="inline-block rounded-[5px] border border-border-strong bg-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums shadow-[var(--ds-card-shadow)]">
                            {r.k}
                          </kbd>
                        ) : (
                          <span className="text-xs font-medium text-fg">{r.k}</span>
                        )}
                      </dt>
                      <dd className="text-xs leading-relaxed text-muted">{r.v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-[var(--ds-well)] px-5 py-3 text-xs text-subtle">
          <span>Open source (MIT) · 100% local in your browser</span>
          <span className="inline-flex items-center gap-3.5">
            <a
              href="https://github.com/abegtin/dropstitch"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-muted transition-colors hover:text-fg"
            >
              GitHub
              <ArrowUpRight className="size-3" />
            </a>
            <a
              href="https://github.com/abegtin/dropstitch/issues"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 transition-colors hover:text-fg"
            >
              Report an issue
              <ArrowUpRight className="size-3" />
            </a>
          </span>
        </div>
      </div>
    </div>
  );
}

export function Hint({ text }: { text: string }) {
  return (
    <span className="group relative z-20 ml-1 inline-flex align-middle">
      <span
        tabIndex={0}
        className="inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full border border-border-strong bg-bg text-[10px] font-medium leading-none text-subtle transition-colors hover:border-fg hover:text-fg focus:border-fg focus:outline-none"
        aria-label={text}
      >
        ?
      </span>
      <span
        role="tooltip"
        className="pointer-events-none absolute right-0 top-[calc(100%+6px)] z-50 hidden w-[17rem] rounded-[var(--radius-md)] border border-border-strong bg-surface p-2.5 text-left text-[11.5px] font-normal leading-snug text-muted shadow-[var(--ds-modal-shadow)] group-hover:block group-focus-within:block"
      >
        {text}
      </span>
    </span>
  );
}

export function GraphLegend() {
  const items = [
    { cls: "bg-danger", t: "Skip" },
    { cls: "bg-freeze", t: "Freeze" },
    { cls: "bg-fg/65", t: "Stutter" },
    { cls: "bg-subtle", t: "Cut" },
    { cls: "bg-ok", t: "After" },
    { cls: "bg-fg", t: "Head" },
  ];
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1">
      {items.map((it) => (
        <li key={it.t} className="flex items-center gap-1.5 text-[11px] text-subtle">
          <span className={`inline-block size-2 rounded-[2px] ${it.cls}`} />
          {it.t}
        </li>
      ))}
    </ul>
  );
}
