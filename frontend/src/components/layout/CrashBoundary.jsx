import { Component } from 'react';

import { api } from '../../api/client.js';

/**
 * The last thing standing between a bug and a blank page (`SA-07`, `PL-04`).
 *
 * There was no error boundary in this application at all. A thrown error in
 * any component unmounted the entire tree, so the failure a person actually
 * met was a white screen — no message, no way back, and nothing recorded
 * anywhere. `ROADMAP.md` put it plainly: *frontend crashes are never captured
 * at all.* Every other kind of failure in this product is logged, correlated
 * and triageable; this one was invisible, which made it the only class of bug
 * that could not be found except by somebody describing it over the phone.
 *
 * Two jobs, in this order of importance.
 *
 * **Tell the person something true.** A white screen reads as "the whole
 * system is down" and is usually one broken screen. The fallback says what
 * happened, offers the two things that actually work — reload, or go back to
 * the start — and shows the correlation id so a support conversation has
 * something to hold on to.
 *
 * **Tell us.** It posts to `/platform/client-errors`, which fingerprints and
 * groups the report exactly as a server error is grouped, so one bad deploy
 * is one row with a count rather than four hundred rows burying everything
 * else.
 *
 * ## Why this is deliberately plain
 *
 * It imports nothing from `components/ui`. A boundary that renders the design
 * system cannot be trusted to render *when the design system is what threw* —
 * and a fallback that crashes is worse than no fallback, because React then
 * unmounts the tree anyway and the person is back to the white screen having
 * also lost the report. The markup here is Tailwind classes on bare elements
 * and nothing else.
 *
 * It is a class component because this is the one thing React still has no
 * hook for: `getDerivedStateFromError` and `componentDidCatch` have no
 * function-component equivalent.
 */
export class CrashBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { crashed: false, correlationId: null };
  }

  static getDerivedStateFromError() {
    // Render the fallback on the very next paint. The report is sent in
    // `componentDidCatch`, which runs after — a person should never wait on
    // a network call to be told something went wrong.
    return { crashed: true };
  }

  componentDidCatch(error, info) {
    this.report(error, info);
  }

  /**
   * Send it, and never let sending it become the problem.
   *
   * Every failure mode here is swallowed on purpose: the endpoint is
   * authenticated, so a crash on the sign-in screen answers 401; a signed-in
   * user hitting the rate limit answers 429; and the server may simply be
   * the thing that is down. None of those are worth a second error on top of
   * the first, and none of them change what the person sees.
   */
  async report(error, info) {
    try {
      const result = await api.post('/platform/client-errors', {
        message: String(error?.message ?? error ?? 'Unknown error').slice(0, 2000),
        name: error?.name ? String(error.name).slice(0, 200) : undefined,
        stack: error?.stack ? String(error.stack).slice(0, 10_000) : undefined,
        componentStack: info?.componentStack
          ? String(info.componentStack).slice(0, 10_000)
          : undefined,
        // The route that was open, not an API path. `hash` is included
        // because this app can be deep-linked into a tab.
        path: `${window.location.pathname}${window.location.search}${window.location.hash}`.slice(
          0,
          500,
        ),
      });

      const correlationId = result?.data?.meta?.correlationId ?? null;
      if (correlationId) this.setState({ correlationId });
    } catch {
      // Deliberately silent. See the note above.
    }
  }

  render() {
    if (!this.state.crashed) return this.props.children;

    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 dark:bg-gray-900">
        <div className="w-full max-w-md rounded border border-gray-200 bg-white p-6 text-center shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <h1 className="text-base font-semibold text-gray-900 dark:text-gray-100">
            This screen stopped working
          </h1>

          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
            Nothing you were looking at has been lost, and the rest of the system is
            unaffected. We have been told about it.
          </p>

          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {/*
              A reload, not a React re-render. Whatever threw is still in the
              tree's state, and clearing the boundary's own flag would simply
              throw again — which looks to a person like the button is broken.
            */}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
            >
              Reload the page
            </button>

            <button
              type="button"
              onClick={() => {
                window.location.href = '/';
              }}
              className="rounded border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              Go to the start
            </button>
          </div>

          {this.state.correlationId && (
            <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
              Quote this if you contact us:{' '}
              <span className="font-mono">{this.state.correlationId}</span>
            </p>
          )}
        </div>
      </div>
    );
  }
}

export default CrashBoundary;
