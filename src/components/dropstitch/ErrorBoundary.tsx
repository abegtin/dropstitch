import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { dlog } from "@/lib/dropstitch/debug-log";

export class ErrorBoundary extends Component<
  { children: ReactNode; onReset?: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Dropstitch crashed", error, info);
    dlog("react.crash", { message: error.message, stack: info.componentStack?.slice(0, 400) });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-lg px-6 py-16 text-fg">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Crash</p>
        <h1 className="mt-3 text-2xl font-medium tracking-tight">Processing blew up this tab</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Usually a long / high-res clip ran the browser out of memory. Start over with a shorter
          cut or lower inference resolution.
        </p>
        <p className="mt-2 font-mono text-xs text-subtle">{this.state.error.message}</p>
        <Button
          className="mt-6"
          onClick={() => {
            this.props.onReset?.();
            this.setState({ error: null });
          }}
        >
          Start over
        </Button>
      </div>
    );
  }
}
