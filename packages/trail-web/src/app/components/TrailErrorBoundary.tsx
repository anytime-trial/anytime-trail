'use client';

import React from 'react';

import type { Messages } from './messages';

interface TrailErrorBoundaryProps {
  readonly children: React.ReactNode;
  readonly height: string;
  readonly messages: Messages;
}

interface TrailErrorBoundaryState {
  readonly error: Error | null;
}

export class TrailErrorBoundary extends React.Component<
  TrailErrorBoundaryProps,
  TrailErrorBoundaryState
> {
  constructor(props: TrailErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): TrailErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    console.error('[trail-web] viewer render failed', error);
  }

  override render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { messages } = this.props;
    return (
      <div className="trail-status" style={{ height: this.props.height }} role="alert" aria-live="assertive">
        <p className="trail-status__title">{messages.errorTitle}</p>
        <p className="trail-status__detail">{error.message || messages.errorUnknown}</p>
        <button
          type="button"
          className="trail-header__button"
          onClick={() => this.setState({ error: null })}
        >
          {messages.retry}
        </button>
      </div>
    );
  }
}
