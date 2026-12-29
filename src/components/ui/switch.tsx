import { cn } from "@/lib/utils";

export function Switch({
  checked,
  disabled,
  onCheckedChange,
  ariaLabel,
  className,
}: {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-0 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-40",
        checked ? "bg-[var(--ds-switch-on)]" : "bg-[var(--ds-switch-off)]",
        className,
      )}
    >
      <span
        className={cn(
          "pointer-events-none block size-4 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.24)] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          checked
            ? "translate-x-[19px] bg-[var(--ds-switch-knob)]"
            : "translate-x-[3px] bg-white",
        )}
      />
    </button>
  );
}
