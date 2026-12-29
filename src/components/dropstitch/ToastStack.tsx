import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ToastItem } from "@/lib/dropstitch/types";

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (!toasts.length) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "pointer-events-auto flex items-center gap-2.5 rounded-[var(--radius-md)] border bg-surface px-3.5 py-2.5 text-xs text-fg shadow-[var(--ds-modal-shadow)]",
            t.tone === "error" ? "border-danger/45" : "border-border-strong",
          )}
        >
          {t.tone === "ok" ? (
            <CheckCircle2 className="size-4 shrink-0 text-ok" />
          ) : t.tone === "warn" || t.tone === "error" ? (
            <AlertTriangle
              className={cn("size-4 shrink-0", t.tone === "error" ? "text-danger" : "text-fg")}
            />
          ) : (
            <Info className="size-4 shrink-0 text-muted" />
          )}
          <span className="min-w-0 flex-1 leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
            className="rounded-[6px] p-1 text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
