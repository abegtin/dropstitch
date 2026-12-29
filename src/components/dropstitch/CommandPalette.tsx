import { useEffect, useMemo, useRef, useState } from "react";
import { Command, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PaletteAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

export function CommandPalette({
  actions,
  onClose,
}: {
  actions: PaletteAction[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = actions.filter((a) => !a.disabled);
    if (!q) return list;
    return list.filter((a) =>
      `${a.label} ${a.group} ${a.keywords ?? ""} ${a.shortcut ?? ""}`.toLowerCase().includes(q),
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const execute = (item: PaletteAction | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--ds-scrim)] p-4 pt-16 backdrop-blur-[4px] sm:pt-24"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-lg overflow-hidden rounded-[var(--radius-xl)] border border-border-strong bg-surface shadow-[var(--ds-modal-shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <Search className="size-4 shrink-0 text-subtle" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(filtered[activeIdx]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Type a command, view mode, model, or export…"
            className="w-full bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
          />
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close palette">
            <X className="size-4" />
          </Button>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-subtle">No matching commands.</p>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => execute(item)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs transition-colors",
                  idx === activeIdx ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="w-16 shrink-0 text-[11px] text-subtle">{item.group}</span>
                  <span className="truncate font-medium">{item.label}</span>
                </div>
                {item.shortcut ? (
                  <kbd className="shrink-0 rounded-[5px] border border-border bg-bg px-1.5 py-0.5 text-[11px] font-medium text-muted">
                    {item.shortcut}
                  </kbd>
                ) : null}
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-[var(--ds-well)] px-4 py-2 text-[11px] text-subtle">
          <span className="inline-flex items-center gap-1.5">
            <Command className="size-3" /> ↑↓ navigate · Enter run · Esc close
          </span>
          <span className="tabular-nums">{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
