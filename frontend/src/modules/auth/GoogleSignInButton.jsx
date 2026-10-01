import { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';

import { loginWithGoogle } from '../../store/authSlice.js';
import { homePathForRole } from '../../router/homePath.js';
import { Alert, Spinner } from '../../components/ui/index.js';

/**
 * Google Identity Services sign-in.
 *
 * GIS, not the deprecated Google Sign-In JavaScript library. The flow produces
 * an ID token which goes straight to our backend for verification — the browser
 * never decides that a sign-in succeeded. See `backend/src/services/authService.js`.
 *
 * The script is loaded on demand rather than in index.html, so a deployment with
 * no Google client configured makes no third-party request at all.
 */
const GIS_SRC = 'https://accounts.google.com/gsi/client';

let scriptPromise = null;

function loadGisScript() {
  if (window.google?.accounts?.id) return Promise.resolve();

  scriptPromise ??= new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Could not load Google sign-in.'));
    document.head.appendChild(script);
  }).catch((err) => {
    // Let a later attempt retry rather than caching the failure forever.
    scriptPromise = null;
    throw err;
  });

  return scriptPromise;
}

export function GoogleSignInButton({ clientId, schoolSlug }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const containerRef = useRef(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);

  // Read inside the callback rather than closing over it, so a re-render does
  // not leave GIS holding a stale school slug.
  const schoolSlugRef = useRef(schoolSlug);
  schoolSlugRef.current = schoolSlug;

  useEffect(() => {
    if (!clientId) return undefined;

    let cancelled = false;

    const handleCredential = async (response) => {
      setError(null);
      const result = await dispatch(
        loginWithGoogle({
          credential: response.credential,
          ...(schoolSlugRef.current ? { schoolSlug: schoolSlugRef.current } : {}),
        }),
      );

      if (loginWithGoogle.fulfilled.match(result)) {
        navigate(homePathForRole(result.payload.user?.role), { replace: true });
      } else {
        setError(result.payload?.message ?? 'Google sign-in failed.');
      }
    };

    loadGisScript()
      .then(() => {
        if (cancelled || !containerRef.current) return;

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: handleCredential,
          // One Tap is intrusive on a shared school office machine.
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        window.google.accounts.id.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          width: containerRef.current.offsetWidth || 320,
          text: 'signin_with',
          shape: 'rectangular',
        });

        setState('ready');
      })
      .catch((err) => {
        if (!cancelled) {
          setState('failed');
          setError(err.message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, dispatch, navigate]);

  if (!clientId) return null;

  return (
    <div className="space-y-2">
      {/* GIS renders its own button into this element. */}
      <div ref={containerRef} className="flex min-h-11 justify-center" />

      {state === 'loading' && (
        <div className="flex justify-center py-1">
          <Spinner size="sm" label="Loading Google sign-in" />
        </div>
      )}

      {/* Email and password still work, so this is a warning, not an error. */}
      {state === 'failed' && (
        <Alert variant="warning">Google sign-in is unavailable. Use your email and password.</Alert>
      )}

      {error && state === 'ready' && <Alert variant="error">{error}</Alert>}
    </div>
  );
}

export default GoogleSignInButton;
