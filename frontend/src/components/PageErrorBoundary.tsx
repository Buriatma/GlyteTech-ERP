import { Component, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { hardReloadPage, isChunkLoadError, reportError } from '../lib/chunkReload';

export type PageErrorKind = 'chunk' | 'offline' | 'other';

export const PAGE_ERROR_TEXT: Record<PageErrorKind, { title: string; text: string }> = {
  chunk: {
    title: "This page didn't load",
    text: 'GlyteTech-ERP was updated while this tab was open. Reload to get the new version. Your saved bills are safe.',
  },
  offline: {
    title: "This page didn't load",
    text: 'You seem to be offline. Check your internet, then reload.',
  },
  other: {
    title: 'Something went wrong on this page',
    text: 'Reload to try again. Your saved bills are safe.',
  },
};

export function pageErrorKind(error: unknown, online: boolean): PageErrorKind {
  if (!isChunkLoadError(error)) {
    return 'other';
  }
  return online ? 'chunk' : 'offline';
}

export function PageErrorCard({ kind }: { kind: PageErrorKind }) {
  const navigate = useNavigate();
  const { title, text } = PAGE_ERROR_TEXT[kind];
  return (
    <section className="card page-error-card" role="alert">
      <h2 className="nav-panel__title">{title}</h2>
      <p className="section-copy">{text}</p>
      <div className="button-row">
        <button type="button" className="button button--primary" onClick={() => void hardReloadPage()}>
          Reload page
        </button>
        <button type="button" className="button button--ghost" onClick={() => navigate('/')}>
          Go to dashboard
        </button>
      </div>
    </section>
  );
}

type State = { error: unknown; hasError: boolean };

/**
 * Sits around a page's content inside Layout, so the header and menu survive a
 * page that fails. Layout keys it by route, which clears the card on navigation.
 */
export default class PageErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, hasError: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, hasError: true };
  }

  componentDidCatch(error: unknown) {
    reportError(error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    return <PageErrorCard kind={pageErrorKind(this.state.error, online)} />;
  }
}
