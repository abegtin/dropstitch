# Contributing to Dropstitch

Thanks for your interest in improving Dropstitch!

## Local Setup

```bash
npm install
npm run fetch:models
npm run dev
```

## Before Opening a Pull Request

1. **Follow [`DESIGN.md`](DESIGN.md):** Keep the UI strictly achromatic Silver Light / Obsidian Dark (`--ds-*` tokens), maintain `>= 4.5:1` WCAG AA contrast in both themes, use `<Switch />` for binary toggles, use `lucide-react` icons, and keep `.ds-stage-host` aspect-ratio locked with zero side cropping.
2. **Keep everything 100% local & private:** Never introduce telemetry, tracking scripts, or server-side video uploads.
3. **Run checks:**
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
4. **Stay focused:** Keep PRs scoped to one feature or bugfix, and include before/after screenshots for visual changes (both Light and Dark themes).
