import { Upload } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ACCEPT = "video/*,.mp4,.m4v,.mov,.webm,.mkv,.avi";

export function FileOpen({
  onFile,
  onFiles,
  multiple,
  label = "Open clip",
  variant = "default",
  size = "default",
  className,
  disabled,
}: {
  onFile: (file: File) => void;
  onFiles?: (files: File[]) => void;
  multiple?: boolean;
  label?: string;
  variant?: "default" | "secondary" | "ghost";
  size?: "default" | "sm" | "lg";
  className?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        buttonVariants({ variant, size }),
        "relative cursor-pointer focus-within:ring-2 focus-within:ring-fg/40",
        disabled && "pointer-events-none opacity-40",
        className,
      )}
    >
      <Upload className="pointer-events-none size-3.5" />
      <span className="pointer-events-none">{label}</span>
      <input
        type="file"
        accept={ACCEPT}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length >= 2 && onFiles) {
            onFiles(list);
          } else if (list[0]) {
            onFile(list[0]);
          }
          e.target.value = "";
        }}
      />
    </label>
  );
}
