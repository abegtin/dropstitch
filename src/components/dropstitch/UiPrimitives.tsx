import type { ReactNode } from "react";

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="overflow-visible rounded-[var(--radius-lg)] border border-border bg-surface p-3.5">
      <p className="text-xs font-medium text-muted">{title}</p>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

export function Restoring({
  status,
  progress,
  name,
  onCancel,
}: {
  status: string;
  progress: number;
  name: string;
  onCancel?: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl rounded-[var(--radius-xl)] border border-border bg-surface p-8">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-medium tracking-tight text-fg">Reloading your clip</h2>
          <p className="mt-1.5 text-sm text-muted">
            Frames are coming back locally{name ? ` (${name})` : ""}. Your clip never left this
            browser.
          </p>
        </div>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="shrink-0 rounded-[8px] border border-border bg-bg px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-fg"
          >
            Cancel
          </button>
        ) : null}
      </div>
      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-bg">
        <div
          className="h-full bg-ok transition-[width] duration-200"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </div>
      <p className="mt-2.5 font-mono text-xs text-muted">{status || "Decoding…"}</p>
    </div>
  );
}
