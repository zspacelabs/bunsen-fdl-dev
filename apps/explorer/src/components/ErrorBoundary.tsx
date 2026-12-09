import { Component, type ReactNode } from "react";

interface State {
  readonly error: Error | null;
}

/** Shows an error a view threw while rendering, in place of the view, instead of a blank page. */
export class ErrorBoundary extends Component<{ readonly children: ReactNode; readonly resetKey: string }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidUpdate(prev: { readonly resetKey: string }): void {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="problems" role="alert">
        <div className="problems-title">The explorer failed to show this view</div>
        <pre>{this.state.error.message}</pre>
      </div>
    );
  }
}
