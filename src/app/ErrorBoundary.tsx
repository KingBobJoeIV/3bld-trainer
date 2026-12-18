/**
 * Catches a render error in one screen so the app shows what broke and a way
 * back, instead of unmounting to a blank page. `App` keys it by route, so
 * navigating anywhere clears the error.
 */

import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { HOME_PATH, navigate } from './router';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h1 className="crash__title">This screen crashed</h1>
        <p className="dim">Your saved history is not affected.</p>
        <pre className="crash__detail mono">{error.message}</pre>
        <button type="button" className="btn btn--primary" onClick={() => navigate(HOME_PATH)}>
          Back to menu
        </button>
      </div>
    );
  }
}

export default ErrorBoundary;
