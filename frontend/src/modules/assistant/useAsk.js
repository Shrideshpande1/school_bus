/**
 * The assistant's client state.
 *
 * A hook rather than a slice: nothing outside the panel needs to know what was
 * asked, and a conversation that survives a navigation would be a conversation
 * nobody closed. It resets when the panel does.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { assistant } from '../../api/assistant.js';

export function useAsk() {
  const [turns, setTurns] = useState([]);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState(null);

  /*
   * The in-flight request, so a second question abandons the first.
   *
   * Without this a slow answer can land after a fast one and overwrite it —
   * the user sees the reply to the question before last, with no sign that is
   * what happened. For an assistant answering questions about which child is
   * on which bus, a silently stale answer is the worst failure available.
   */
  const inFlight = useRef(null);

  useEffect(() => {
    let live = true;
    assistant
      .status()
      .then((s) => live && setStatus(s))
      .catch(() => live && setStatus({ enabled: false }));
    return () => {
      live = false;
      inFlight.current?.abort();
    };
  }, []);

  const ask = useCallback(async (question) => {
    const text = String(question ?? '').trim();
    if (!text) return;

    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    setTurns((prev) => [...prev, { role: 'user', text }]);
    setPending(true);

    try {
      const reply = await assistant.ask(text, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setTurns((prev) => [...prev, { role: 'assistant', ...reply }]);
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'ERR_CANCELED') return;
      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          answer:
            err?.response?.data?.error?.message ??
            'Something went wrong asking that. Try again in a moment.',
          failed: true,
          links: [],
        },
      ]);
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setPending(false);
      }
    }
  }, []);

  const reset = useCallback(() => {
    inFlight.current?.abort();
    inFlight.current = null;
    setTurns([]);
    setPending(false);
  }, []);

  return { turns, pending, status, ask, reset };
}

export default useAsk;
