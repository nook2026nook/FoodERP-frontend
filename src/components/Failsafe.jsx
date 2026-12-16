import { Component, useEffect, useState } from 'react';

const reload = () => window.location.reload();

/** A render error shows this instead of a blank page. */
export class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="max-w-md mx-auto my-20 p-6 text-center space-y-3">
        <p className="text-sm font-bold text-slate-800">Something went wrong on this screen.</p>
        <button type="button" onClick={reload} className="px-4 py-2 bg-slate-900 text-white text-xs font-bold rounded-xl">Reload</button>
      </div>
    );
  }
}

/** Screens show their empty state when a load fails, so say plainly that the data is not there. */
export function ServerErrorBanner() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const show = () => setFailed(true);
    window.addEventListener('erp:server-error', show);
    return () => window.removeEventListener('erp:server-error', show);
  }, []);
  if (!failed) return null;
  return (
    <div role="alert" className="fixed top-0 inset-x-0 z-[100] flex flex-wrap items-center justify-center gap-3 bg-rose-700 text-white text-xs font-bold px-4 py-2 no-print">
      <span>Some data could not be loaded from the server. Figures on this screen may be missing or wrong.</span>
      <button type="button" onClick={reload} className="underline">Reload</button>
      <button type="button" onClick={() => setFailed(false)} className="underline">Dismiss</button>
    </div>
  );
}
