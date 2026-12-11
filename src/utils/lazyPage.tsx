import React, { ComponentType, lazy, Suspense } from 'react';
import { isChunkLoadError, reloadForNewBuild } from './staleBuild';

/** Shows a message with a Reload button instead of a blank screen when a page fails to load or crashes. */
class PageBoundary extends React.Component<{ children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  componentDidCatch(error: unknown) {
    console.error('[page] failed:', error);
    if (isChunkLoadError(error)) reloadForNewBuild();
  }
  render() {
    if (!this.state.error) return this.props.children;
    const stale = isChunkLoadError(this.state.error);
    return (
      <div className="flex-1 p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-5 text-sm">
          <p className="font-bold text-slate-900">{stale ? 'A new version of the portal is available.' : 'This page could not be shown.'}</p>
          <p className="mt-1 text-slate-500">{stale ? 'Reload to continue.' : 'Reload the page. If it keeps happening, tell your administrator.'}</p>
          <button onClick={() => window.location.reload()} className="mt-3 rounded-lg bg-[#6A3DE8] px-3 py-1.5 text-xs font-bold text-white">Reload</button>
        </div>
      </div>
    );
  }
}

/** Loads a big screen only when it is first opened, so the first page load downloads much less code. Use like a normal component. */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const Lazy = lazy(() => load().then((component) => ({ default: component as ComponentType<any> })));
  const Page: React.FC<P> = (props) => (
    <PageBoundary>
      <Suspense fallback={<div className="flex-1 p-6 text-sm text-slate-500">Loading…</div>}>
        <Lazy {...(props as any)} />
      </Suspense>
    </PageBoundary>
  );
  return Page;
}
