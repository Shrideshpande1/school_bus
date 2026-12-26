import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';

import { billing as billingApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { useAuth, usePermission } from '../../hooks/useAuth.js';
import { selectTenant } from '../../store/authSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { Alert, Button } from '../ui/index.js';
import { ACCESS_MESSAGE } from '../../modules/billing/billingLook.js';

/**
 * Tell a school its subscription is in the way, before a save is refused
 * (`SA-26`).
 *
 * The gate lives in `resolveTenant` and answers every write with a 402. That
 * is correct and it is also a terrible first time to find out: somebody
 * fills in a student form, presses Save and is told the school owes money.
 * This is the same decision, read once per shell and shown at the top of
 * every screen, so the refusal is never the first news.
 *
 * It renders nothing in the ordinary case, which is almost always — one
 * cheap request on load, and silence unless there is something to say.
 *
 * Deliberately **not** shown for `NEVER_SOLD`: a school nothing has been
 * sold to is working normally, and a banner saying so would be an
 * advertisement on every page of a product somebody is trying to use.
 */
export function SubscriptionBanner() {
  const { can } = usePermission();
  const { user } = useAuth();
  const tenant = useSelector(selectTenant);
  const navigate = useNavigate();

  /*
   * Only ask when there is a school to ask about.
   *
   * A system administrator between tenants has no `schoolId`, and
   * `/billing/access` is tenant-scoped — so asking anyway answered
   * `TENANT_REQUIRED` on every page load of the platform plane. Harmless and
   * wrong: a 400 in the console on every navigation is the sort of noise
   * that trains people to ignore the console.
   */
  const schoolId = user?.schoolId ?? tenant?.schoolId ?? null;

  /*
   * And only when the viewer may actually ask.
   *
   * `/billing/access` is gated on `school.view`, which a caretaker does not
   * hold — and the desk shell mounts for them for the instant it takes a
   * gated route to redirect to `/forbidden`, so the banner fired and
   * collected a 403 on the way past. Harmless, and exactly the kind of noise
   * that teaches people to ignore the console.
   */
  const mayAsk = schoolId && can(P.SCHOOL_VIEW);

  const fetcher = useCallback(
    () => (mayAsk ? billingApi.access().catch(() => null) : Promise.resolve(null)),
    [mayAsk],
  );
  const { data } = useRecord(fetcher, mayAsk ? schoolId : 'cannot-ask');

  if (!mayAsk || !data) return null;

  const message = ACCESS_MESSAGE[data.reason];
  if (!message) return null;

  const restricted = data.state === 'RESTRICTED';

  return (
    <div className="mx-auto max-w-[1400px] px-3 pt-3">
      <Alert variant={restricted ? 'error' : 'warning'} title={message.title}>
        {message.body}

        {can(P.SUBSCRIPTION_VIEW) && (
          <span className="mt-2 block">
            <Button
              size="sm"
              variant={restricted ? 'primary' : 'secondary'}
              onClick={() => navigate('/billing')}
            >
              {restricted ? 'Renew now' : 'Open billing'}
            </Button>
          </span>
        )}
      </Alert>
    </div>
  );
}

export default SubscriptionBanner;
