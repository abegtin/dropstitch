---
name: Dropstitch
description: Surgical local frame-repair and A/B video comparison studio in achromatic Silver Light and Obsidian Dark.
colors:
  obsidian-ink: "#111214"
  pure-paper: "#ffffff"
  silver-canvas: "#f3f4f6"
  silver-well: "#f7f8fa"
  silver-recess: "#eaecf0"
  graphite-muted: "#555961"
  slate-subtle: "#60656f"
  dark-canvas: "#101113"
  dark-surface: "#16171a"
  dark-recess: "#212327"
  dark-seg-active: "#272a30"
  dark-well: "#0c0d0f"
  chalk-ink: "#f1f2f4"
  dark-muted: "#a6abb6"
  dark-subtle: "#9197a4"
  signal-drop: "#c83e32"
  signal-drop-dark: "#d65a4f"
  signal-ok: "#15804b"
  signal-ok-dark: "#4cc38a"
  signal-freeze: "#475569"
  signal-freeze-dark: "#8fa3b8"
typography:
  display:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.2rem, 3.3vw, 3.85rem)"
    fontWeight: 600
    lineHeight: 1.04
    letterSpacing: "-0.032em"
  subtitle:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.25rem, 1.75vw, 1.95rem)"
    fontWeight: 400
    lineHeight: 1.22
    letterSpacing: "-0.02em"
  panel-title:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "\"tnum\" 1"
  control:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.2
    fontFeature: "\"tnum\" 1"
  caption:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
    fontFeature: "\"tnum\" 1"
  micro:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.3
    fontFeature: "\"tnum\" 1"
rounded:
  xs: "4px"
  pill-inner: "6px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "16px"
  pill: "9999px"
spacing:
  header: "52px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  gutter-lg: "40px"
components:
  button-primary:
    backgroundColor: "{colors.obsidian-ink}"
    textColor: "{colors.pure-paper}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.pure-paper}"
    textColor: "{colors.obsidian-ink}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "40px"
  switch-track:
    backgroundColor: "{colors.silver-recess}"
    rounded: "{rounded.pill}"
    width: "38px"
    height: "22px"
  segmented-control:
    backgroundColor: "{colors.silver-canvas}"
    rounded: "9px"
    padding: "3px"
    height: "32px"
  inspector-rail:
    backgroundColor: "{colors.pure-paper}"
    width: "344px"
    padding: "20px"
---

# Design System: Dropstitch

## Overview
**Creative North Star: "The Precision Finishing Suite"**

Dropstitch is a browser-native video finishing instrument for AI filmmakers, VFX compositors, and editors who need to diagnose broken frames, rebuild stutters locally, and compare renders side by side. Its chrome stays strictly achromatic between Silver Light (`#f3f4f6` / `#ffffff`) and Obsidian Dark (`#101113` / `#16171a`) so the user's video frame is always the sole chromatic focus. Color enters only as a calibrated diagnostic signal — never as decorative orange, SaaS blue, or glowing gradients.

**Key Characteristics:**
- Achromatic Silver Light and Obsidian Dark chrome with full WCAG AA contrast (`>= 4.5:1`) on every text role.
- Full-bleed edge alignment shared across the sticky `52px` header, Hero stage, Auto/Studio rails, and Compare desk.
- Turnkey 1-click **Auto** mode progressing cleanly into surgical **Studio** controls with identical `344px` rail width.
- Unified self-hosted `Public Sans` with global `tabular-nums` (zero monospace costume spam).

## Colors
Strict achromatic neutrals paired with three semantic-only diagnostic signals.

### Primary
- **Obsidian Ink** (`#111214` Light / **Chalk Ink** `#f1f2f4` Dark): Primary buttons, active switch tracks, radio indicators, and headings.

### Neutral
- **Canvas** (`#f3f4f6` / `#101113`): Backdrop and segmented-control wells.
- **Surface** (`#ffffff` / `#16171a`): Sticky header, inspector rails, modals, and cards.
- **Well** (`#f7f8fa` / `#0c0d0f`): Pinned bottom action docks and motion scope bars.
- **Recess & Seg Active** (`#eaecf0` / `#212327`, active pill `#ffffff` / `#272a30`): Hover fills, progress tracks, and elevated segmented pills (`.ds-seg-active`).
- **Muted / Subtle** (`#555961` & `#60656f` Light; `#a6abb6` & `#9197a4` Dark): Secondary and metadata copy calibrated to `>= 5.1:1` contrast.

### Diagnostic Signals (Semantic Only)
- **Signal Drop** (`#c83e32` / `#d65a4f`): Dropped-frame markers, timeline hitch ticks, destructive CTAs.
- **Signal OK** (`#15804b` / `#4cc38a`): Verified clean repairs, active compare count, healthy motion curves.
- **Signal Freeze** (`#475569` / `#8fa3b8`): Frozen duplicate-frame holds.

### Named Rules
**The Chromatic Silence Rule.** Never introduce decorative orange, amber glow, or generic SaaS blue on chrome, focus rings, or text selection (`::selection` stays monochrome).

**The Semantic-Only Signal Rule.** Crimson, emerald, and cool slate denote frame diagnostics and repair state only — never marketing emphasis.

**The Dual-Theme Parity Rule.** Every surface, scrim, active pill, scrollbar, and `<meta name="theme-color">` resolves via `--ds-*` tokens across Light and Dark.

## Typography
Self-hosted `Public Sans` (`400`/`500`/`600`) carries every role with global `tabular-nums` so timecodes (`00:00:01:12`) and frame counters (`f74`) never shift horizontally.
- **Display** (`600`, `clamp(2.2rem, 3.3vw, 3.85rem)`, `1.04`, `-0.032em`): Hero headline only.
- **Subtitle** (`400`, `clamp(1.25rem, 1.75vw, 1.95rem)`, `1.22`, `-0.02em`): Hero secondary value statement.
- **Panel Title** (`600`, `16px`, `1.3`, `-0.02em`): Diagnosis summaries and modal titles.
- **Body / Control / Caption / Micro**: `14px` prose (`44ch`–`65ch`), `13px` controls, `12px` metadata, `11px` compact Studio timeline badges.

**The Zero-Costume-Mono Rule.** Never reach for monospace as technical decoration; rely on `Public Sans` + `tabular-nums`.

## Layout
- **Sticky `52px` Header:** Full-bleed (`px-3.5 sm:px-8 lg:px-10`), clean flex on `<640px` mobile (zero wordmark collision), dead-center 3-column grid (`1fr auto 1fr`) on `sm+`.
- **Hero Fit-to-Window:** Fills `calc(100dvh - 52px)` cleanly with fluid 16:9 `HeroWipeDemo` capped by `calc((100dvh - 310px) * 16 / 9)`.
- **Auto & Studio Split:** Full-height fluid left stage + locked `344px` right inspector rail separated by a `1px` hairline (zero width shift when toggling `Auto | Studio`).
- **Compare Workspace:** Full-bleed viewport container matching header edges; hides slot strip when empty so one calm dropzone leads.
- **Zero-Crop Aspect Lock (`.ds-stage-host`):** `container-type: size; display: grid; place-items: center` guarantees exact native aspect ratio with zero side cropping.

## Elevation & Depth
Tonal stepping + `1px` hairline borders (`--ds-border` / `--ds-border-strong`) carry structure; shadows stay reserved for floating surfaces (`card-shadow` Light only, `shadow-soft` Hero wipe & toasts, `modal-shadow` over `--ds-scrim`).

## Shapes
Concentric radii: `4px` tags, `6px` nested pills inside `9px` segmented tracks (`32px` tall), `8px` buttons & header controls, `10px–12px` panels & hero frame, `16px` modals & workspace cards, `9999px` pill `<Switch />` toggles (`38×22px`).

## Components
- **Buttons (`Button`)**: Monochrome `default` (`bg-accent text-accent-fg`), `secondary` (bordered surface), `ghost` (`32×32px` icon & modal close buttons), `danger`. `150ms` `cubic-bezier(0.22, 1, 0.36, 1)`.
- **File Open (`FileOpen`)**: `<label>` wrapper with `sr-only` `<input type="file">` (never `opacity-[0.01]` overlay text bleed).
- **Pill Switch (`Switch`)**: Accessible `role="switch"` monochrome toggle replacing all checkboxes.
- **Segmented Control**: `32px` recessed track with `.ds-seg-active` elevated pill for crisp Light & Dark parity.
- **Radio Option Cards**: Accessible `role="radiogroup"` cards with explicit monochrome radio indicator dot + `ring-1 ring-fg/15`.
- **Interactive A/B Wipe & Auto Timeline**: Lucide `ArrowLeftRight` handle (zero Unicode arrows), clickable `bg-danger` hitch ticks on the Auto scrub bar, and uniform `32×32px` close buttons across all modals and PiP.

## Do's and Don'ts

### Do:
- **Do** keep the scissors mark next to `Dropstitch` and clickable `@begtinOji` (`https://x.com/begtinOji`) + `Telegram` (`https://t.me/begtinoji`).
- **Do** enforce exact native aspect ratios in `.ds-stage-host` and `>= 4.5:1` WCAG AA contrast in both themes.
- **Do** use `lucide-react` icons everywhere (never Unicode `⇆` / `↗` or emoji) and `<kbd>` badges only for actual keyboard shortcuts.
- **Do** theme browser surfaces (`::selection`, `caret-color`, thin scrollbars, `<meta name="theme-color">`) from `--ds-*`.

### Don't:
- **Don't** introduce orange, neon cyan, purple gradients, or generic SaaS blue accents.
- **Don't** box workspace views into narrower `max-w-*` containers that break alignment with the full-bleed header.
- **Don't** nest bordered cards inside the `344px` inspector rails or replace `<Switch />` toggles with raw checkboxes.
- **Don't** add eyebrow/kicker labels above headlines or arbitrary `01`/`02`/`03` badges.
