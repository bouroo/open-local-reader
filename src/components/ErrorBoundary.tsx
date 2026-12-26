import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        className="flex min-h-screen items-center justify-center p-6"
        style={{ background: "var(--surface-bg)", color: "var(--text-primary)" }}
      >
        <div
          className="themed-card w-full max-w-md space-y-4 rounded-2xl p-6 text-center shadow-lg"
          role="alert"
        >
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
            An unexpected display error occurred. Your saved settings and cached chapters are still in this browser.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              className="themed-btn px-4 py-2 text-sm"
              onClick={() => this.setState({ hasError: false })}
            >
              Try again
            </button>
            <button
              type="button"
              className="themed-btn-primary px-4 py-2 text-sm"
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
