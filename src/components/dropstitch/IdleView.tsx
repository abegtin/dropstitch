import { ArrowUpRight, Check, Cpu, Lock, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileOpen } from "@/components/dropstitch/FileOpen";
import { HeroWipeDemo } from "@/components/dropstitch/HeroWipeDemo";
import { MAX_FRAMES } from "@/lib/dropstitch/extract";
import type { ComputeCapabilities } from "@/lib/dropstitch/rife";

export function IdleView({
  onFile,
  onComparePair,
  onOpenCompare,
  reading,
  status,
  progress,
  caps,
}: {
  onFile: (file: File) => void;
  onComparePair: (fileA: File, fileB: File) => void;
  onOpenCompare: () => void;
  reading?: boolean;
  status?: string;
  progress?: number;
  caps: ComputeCapabilities | null;
}) {
  const computeLabel = caps?.webgpu
    ? "100% local on your GPU"
    : caps?.wasmThreaded
      ? `100% local (${caps.threads}-thread CPU)`
      : "100% local in your browser";

  return (
    <div className="flex min-h-[calc(100dvh-52px)] w-full flex-col justify-between px-5 py-5 sm:px-8 lg:h-[calc(100dvh-52px)] lg:overflow-hidden lg:px-10 lg:py-6">
      {/* Full-bleed Fit-to-Window Split Stage (aligned edge-to-edge with header) */}
      <div className="my-auto grid w-full items-center gap-8 py-2 lg:grid-cols-[minmax(360px,0.72fr)_minmax(0,1.45fr)] lg:gap-12 xl:grid-cols-[minmax(420px,0.68fr)_minmax(0,1.55fr)] xl:gap-16">
        <div className="max-w-[34rem]">
          <h1 className="text-[clamp(2.2rem,3.3vw,3.85rem)] font-semibold leading-[1.04] tracking-[-0.032em] text-fg">
            Fix stuttering AI video.
          </h1>
          <p className="mt-2.5 text-[clamp(1.25rem,1.75vw,1.95rem)] font-normal leading-[1.22] tracking-[-0.02em] text-muted">
            Compare renders in one wipe.
          </p>

          <p className="mt-5 max-w-[46ch] text-[clamp(0.94rem,1.05vw,1.06rem)] leading-[1.58] text-muted">
            Unlike FPS boosters or global optical flow that smear every frame, Dropstitch detects
            frozen holds, skips, and AI stutters — rebuilding only the broken frames while clean
            footage stays untouched.
          </p>

          {!reading ? (
            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <FileOpen
                onFile={onFile}
                onFiles={(files) => {
                  if (files.length >= 2) onComparePair(files[0]!, files[1]!);
                }}
                multiple
                size="lg"
                label="Open video"
              />
              <Button type="button" variant="secondary" size="lg" onClick={onOpenCompare}>
                Compare two videos
              </Button>
            </div>
          ) : (
            <div className="mt-7 max-w-md rounded-[var(--radius-md)] border border-border bg-surface p-4 shadow-[var(--ds-card-shadow)]">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>{status || "Decoding frames locally…"}</span>
                <span className="font-mono text-fg">{Math.round((progress ?? 0) * 100)}%</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full bg-fg transition-[width] duration-200"
                  style={{ width: `${Math.round((progress ?? 0) * 100)}%` }}
                />
              </div>
            </div>
          )}

          <p className="mt-3.5 text-[12.5px] text-subtle">
            Or drop MP4, HEVC, ProRes (.mov), or WebM anywhere on this window · up to {MAX_FRAMES}f
          </p>
        </div>

        {/* Right: Fluid Fit-to-Window 16:9 Live Before/After Wipe */}
        <div className="ml-auto w-full min-w-0 max-w-[min(100%,calc((100dvh-310px)*16/9))] space-y-2.5">
          <HeroWipeDemo />
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-subtle">
            <span>Drag the divider to compare before and after</span>
            <span>Clean frames pass through untouched</span>
          </div>
        </div>
      </div>

      {/* Bottom Trust & Spec Bar (full-bleed aligned with header & stage) */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-t border-border pt-4 text-[13px] text-muted">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Check className="size-3.5 text-subtle" />
            Free &amp; open source
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <UserX className="size-3.5 text-subtle" />
            No sign-up
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Cpu className="size-3.5 text-subtle" />
            {computeLabel}
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Lock className="size-3.5 text-subtle" />
            Private — files never leave your device
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-subtle">
          <span>Up to 4K · Resolve CSV &amp; EDL</span>
          <span className="hidden text-border-strong sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-x-3.5 whitespace-nowrap">
            <a
              href="https://github.com/abegtin/dropstitch"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-muted underline-offset-2 transition-colors hover:text-fg hover:underline"
            >
              GitHub
              <ArrowUpRight className="size-3" />
            </a>
            <a
              href="https://x.com/begtinOji"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-muted underline-offset-2 transition-colors hover:text-fg hover:underline"
            >
              X (@begtinOji)
              <ArrowUpRight className="size-3" />
            </a>
            <a
              href="https://t.me/begtinoji"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 transition-colors hover:text-fg"
            >
              Telegram
              <ArrowUpRight className="size-3" />
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
