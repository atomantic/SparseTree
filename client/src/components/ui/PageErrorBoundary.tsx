import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link } from '../../lib/router';

type Props = { children: ReactNode; resetKey: string };
type State = { hasError: boolean };

export class PageErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page rendering failed', error, info.componentStack);
  }

  componentDidUpdate(previousProps: Props) {
    if (previousProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <section role="alert" className="mx-auto max-w-xl p-6 text-app-text">
          <h1 className="text-xl font-semibold">This page could not be displayed</h1>
          <p className="mt-2 text-app-text-muted">Something went wrong while drawing this page. Try reloading it or return to the dashboard.</p>
          <div className="mt-4 flex gap-4">
            <button type="button" className="rounded-md bg-app-accent px-4 py-2 text-white" onClick={() => window.location.reload()}>
              Reload page
            </button>
            <Link className="rounded-md px-4 py-2 text-app-accent underline" to="/">
              Go to dashboard
            </Link>
          </div>
        </section>
      );
    }

    return this.props.children;
  }
}
