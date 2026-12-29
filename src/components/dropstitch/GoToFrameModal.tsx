import { useEffect, useRef, useState } from "react";
import { CornerDownLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseFrameOrTimecode, smpteTimecode } from "@/lib/dropstitch/format";

export function GoToFrameModal({
  fps,
  maxFrame,
  currentFrame,
  onJump,
  onClose,
}: {
  fps: number;
  maxFrame: number;
  currentFrame: number;
  onJump: (frame: number) => void;
  onClose: () => void;
}) {
  const [val, setVal] = useState(String(currentFrame));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const parsed = parseFrameOrTimecode(val, fps, maxFrame);

  const submit = () => {
    if (parsed == null) return;
    onJump(parsed);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--ds-scrim)] p-4 pt-24 backdrop-blur-[4px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="goto-frame-title"
        className="w-full max-w-sm rounded-[var(--radius-xl)] border border-border-strong bg-surface p-4 shadow-[var(--ds-modal-shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="goto-frame-title" className="text-[14px] font-semibold tracking-[-0.015em] text-fg">
            Go to frame or timecode
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </Button>
        </div>

        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            ref={inputRef}
            type="text"
            value={val}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
            }}
            placeholder="142, f142, 5.5s, or 00:00:05:12"
            className="h-9 flex-1 rounded-[var(--radius-sm)] border border-border-strong bg-bg px-3 text-xs text-fg tabular-nums placeholder:text-subtle focus:border-fg focus:outline-none"
          />
          <Button type="submit" size="sm" className="h-9 px-3.5" disabled={parsed == null}>
            <CornerDownLeft className="size-3.5" />
            Go
          </Button>
        </form>

        <p className="mt-2.5 text-xs text-muted tabular-nums">
          {parsed != null
            ? `Frame f${parsed} / ${maxFrame} · ${smpteTimecode(parsed, fps)} @ ${fps} fps`
            : `Enter a frame (0–${maxFrame}), seconds (4.2s), or SMPTE (00:00:04:12).`}
        </p>
      </div>
    </div>
  );
}
