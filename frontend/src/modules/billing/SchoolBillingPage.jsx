import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import clsx from 'clsx';
import {
  Check,
  CreditCard,
  FileText,
  Package as PackageIcon,
  Receipt,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

import { billing as billingApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Select,
  Tabs,
  Textarea,
} from '../../components/ui/index.js';
import {
  daysUntil,
  formatPaise,
  seatState,
  ACCESS_MESSAGE,
  FEATURE_LABEL,
  FEATURE_KEYS,
  INVOICE_STATUS_LABEL,
  INVOICE_STATUS_TONE,
  PAYMENT_METHODS,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUS_TONE,
  REQUEST_STATUS_LABEL,
  REQUEST_STATUS_TONE,
  SUBSCRIPTION_STATUS_LABEL,
  SUBSCRIPTION_STATUS_TONE,
  TERM_LABEL,
} from './billingLook.js';

/**
 * A school's own billing (`SC-19`, `SA-24`–`SA-26`).
 *
 * This page used to be a statement with nothing on it to press. It said "your
 * account manager will put you on a package when you are ready", which was
 * true and was also the whole problem: the only way onto a package was for
 * somebody at the platform to do it, so a school that wanted to renew at
 * eleven on a Sunday night had to send an email and wait.
 *
 * It is now the place the sale happens, from the buyer's side. Four tabs in
 * the order the work actually goes:
 *
 *   **Plan** — what we are on, what we are using, how long is left.
 *   **Packages** — the shop window, priced by the server, with the trial
 *                  if this school has not used it.
 *   **Requests** — where the ones we have asked for have got to, and the
 *                  quotation to accept when it arrives.
 *   **Invoices** — what we owe, and the form to tell them we have paid.
 *
 * The thing to understand reading this file: **none of these buttons grants
 * anything.** Requesting is a question, accepting is a promise, declaring a
 * transfer is a claim. The term starts when the platform confirms the money,
 * which is a screen in a different part of the product behind a permission
 * nobody here holds.
 */
const PANEL_ID = 'billing-panel';

export function SchoolBillingPage() {
  const { can } = usePermission();
  const [tab, setTab] = useState('plan');

  const fetcher = useCallback(
    () =>
      Promise.all([
        billingApi.mine(),
        billingApi.catalogue().catch(() => ({ packages: [], trialAvailable: false })),
        billingApi.requests().catch(() => []),
        billingApi.quotations().catch(() => []),
        billingApi.payments().catch(() => []),
        billingApi.access().catch(() => null),
      ]),
    [],
  );

  const { data, loading, error, reload } = useRecord(fetcher, 'my-billing');

  if (loading && !data) return <LoadingState label="Loading your plan…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const [mine = {}, catalogue = {}, requests = [], quotations = [], payments = [], access] =
    data ?? [];

  const { current, usage, invoices = [] } = mine;

  const canBuy = can(P.SUBSCRIPTION_REQUEST);

  /* The one thing worth interrupting for, on every tab. */
  const notice = access && ACCESS_MESSAGE[access.reason];

  const openRequests = requests.filter(
    (r) => !['ACTIVATED', 'REJECTED', 'WITHDRAWN'].includes(r.status),
  );
  /*
   * Only offers a school can actually act on. A `SENT` quotation whose
   * request has ended is not one, and advertising it sends somebody to a
   * form that leads nowhere.
   */
  const quotedRequestIds = new Set(
    requests.filter((r) => r.status === 'QUOTED').map((r) => String(r.quotationId)),
  );
  const awaitingAcceptance = quotations.filter(
    (q) => q.status === 'SENT' && quotedRequestIds.has(String(q._id)),
  );
  const owing = invoices.filter((i) => i.status !== 'PAID' && i.status !== 'VOID');

  const tabs = [
    { value: 'plan', label: 'Plan' },
    { value: 'packages', label: 'Packages' },
    {
      value: 'requests',
      label: openRequests.length ? `Requests (${openRequests.length})` : 'Requests',
    },
    { value: 'invoices', label: owing.length ? `Invoices (${owing.length})` : 'Invoices' },
  ];

  return (
    <div className="space-y-4">
      {notice && (
        <Alert
          variant={access.state === 'RESTRICTED' ? 'error' : 'warning'}
          title={notice.title}
        >
          {notice.body}
          {canBuy && access.state === 'RESTRICTED' && (
            <span className="mt-2 block">
              <Button size="sm" onClick={() => setTab('packages')}>
                See the packages
              </Button>
            </span>
          )}
        </Alert>
      )}

      {/*
        An offer waiting to be accepted is the one thing on this page with a
        deadline on it, so it is called out above the tabs rather than left
        for somebody to find.
      */}
      {awaitingAcceptance.length > 0 && tab !== 'requests' && (
        <Alert variant="info" title="You have a quotation waiting">
          {awaitingAcceptance.length === 1
            ? `${awaitingAcceptance[0].number} is ready for you to accept.`
            : `${awaitingAcceptance.length} quotations are ready for you to accept.`}{' '}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => setTab('requests')}
          >
            Open them
          </button>
        </Alert>
      )}

      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Billing" panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {tab === 'plan' && (
          <div className="space-y-4">
            {current ? <PlanCard subscription={current} /> : <NoPlan onBrowse={() => setTab('packages')} canBuy={canBuy} />}
            {usage && <UsageCard usage={usage} />}
          </div>
        )}

        {tab === 'packages' && (
          <PackagesTab catalogue={catalogue} current={current} canBuy={canBuy} onDone={reload} />
        )}

        {tab === 'requests' && (
          <RequestsTab
            requests={requests}
            quotations={quotations}
            canBuy={canBuy}
            onDone={reload}
          />
        )}

        {tab === 'invoices' && (
          <InvoicesTab invoices={invoices} payments={payments} onDone={reload} />
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Plan                                                                       */
/* -------------------------------------------------------------------------- */

function NoPlan({ onBrowse, canBuy }) {
  return (
    <Card>
      <EmptyState
        icon={PackageIcon}
        title="No package on this school yet"
        description="Everything is available while nothing has been sold. Pick a package when you are ready — or start the free trial."
        action={
          canBuy ? (
            <Button icon={PackageIcon} onClick={onBrowse}>
              See the packages
            </Button>
          ) : undefined
        }
      />
    </Card>
  );
}

function PlanCard({ subscription }) {
  const left = daysUntil(subscription.endsOn);
  const isTrial = subscription.status === 'TRIAL';

  return (
    <Card>
      <CardHeader
        title={subscription.packageName}
        description={`${TERM_LABEL[subscription.term] ?? subscription.term} · ${
          subscription.startsOn ? format(new Date(subscription.startsOn), 'd MMM yyyy') : ''
        } – ${subscription.endsOn ? format(new Date(subscription.endsOn), 'd MMM yyyy') : ''}`}
        action={
          <Badge tone={SUBSCRIPTION_STATUS_TONE[subscription.status] ?? 'idle'}>
            {SUBSCRIPTION_STATUS_LABEL[subscription.status] ?? subscription.status}
          </Badge>
        }
      />

      <CardBody className="space-y-4">
        {left != null && left <= 30 && (
          <Alert
            variant={left < 0 ? 'error' : 'warning'}
            title={
              left < 0
                ? `${isTrial ? 'Your trial' : 'Your subscription'} ended ${Math.abs(left)} day(s) ago`
                : `${isTrial ? 'Your trial' : 'Your subscription'} ends in ${left} day(s)`
            }
          >
            Renew from the Packages tab. Nothing is deleted when a term ends.
          </Alert>
        )}

        {!isTrial && (
          <dl className="grid gap-3 sm:grid-cols-3">
            <Figure label="Per year" value={formatPaise(subscription.pricePerYearPaise)} />
            <Figure
              label={`${subscription.years} year${subscription.years === 1 ? '' : 's'}`}
              value={formatPaise(subscription.netPaise)}
              hint={
                subscription.discountPercent > 0
                  ? `${subscription.discountPercent}% off ${formatPaise(subscription.grossPaise)}`
                  : undefined
              }
            />
            <Figure
              label="Renewal due"
              value={
                subscription.renewalDueOn
                  ? format(new Date(subscription.renewalDueOn), 'd MMM yyyy')
                  : '—'
              }
            />
          </dl>
        )}

        <FeatureList features={subscription.features} />
      </CardBody>
    </Card>
  );
}

function FeatureList({ features }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        Included
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {FEATURE_KEYS.map((key) => {
          const on = features?.[key] !== false;

          return (
            <li key={key}>
              <span
                className={clsx(
                  'inline-flex items-center gap-1 rounded px-2 py-1 text-xs',
                  on
                    ? 'bg-status-ok-bg text-green-900 dark:bg-status-ok-bg-dk dark:text-green-100'
                    : 'bg-gray-100 text-gray-400 line-through dark:bg-gray-700 dark:text-gray-500',
                )}
              >
                {on && <ShieldCheck className="size-3" aria-hidden="true" />}
                {FEATURE_LABEL[key]}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Figure({ label, value, hint }) {
  return (
    <div>
      <dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-gray-100">
        {value}
      </dd>
      {hint && <p className="text-xs text-status-ok">{hint}</p>}
    </div>
  );
}

function UsageCard({ usage }) {
  const rows = [
    ['Students', usage.students],
    ['Buses', usage.buses],
    ['Staff accounts', usage.staff],
  ];

  return (
    <Card>
      <CardHeader
        title="What you are using"
        description="Counted live — removing a record gives the seat back"
      />

      <CardBody>
        <ul className="space-y-3">
          {rows.map(([label, line]) => {
            const state = seatState(line);
            const pct = line?.limit ? Math.min(100, (line.used / line.limit) * 100) : 0;

            return (
              <li key={label}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm text-gray-700 dark:text-gray-200">{label}</span>
                  <span className="text-sm tabular-nums text-gray-900 dark:text-gray-100">
                    {line?.used ?? 0}
                    {line?.limit != null && ` / ${line.limit}`}
                    <Badge tone={state.tone} className="ml-2">
                      {state.label}
                    </Badge>
                  </span>
                </div>

                {line?.limit != null && (
                  <div
                    className="mt-1 h-1.5 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
                    role="progressbar"
                    aria-valuenow={line.used}
                    aria-valuemin={0}
                    aria-valuemax={line.limit}
                    aria-label={`${label} used`}
                  >
                    <div
                      className={clsx(
                        'h-full transition-all',
                        state.tone === 'danger'
                          ? 'bg-status-danger'
                          : state.tone === 'warn'
                            ? 'bg-status-warn'
                            : 'bg-status-ok',
                      )}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* Packages — the shop window                                                 */
/* -------------------------------------------------------------------------- */

/**
 * `SA-24`. Every package, every term, priced by the server.
 *
 * The figures are never computed here. A buyer being shown arithmetic done
 * in the browser and charged arithmetic done on the server is two sources of
 * truth for one number, and they will differ the first time a discount has
 * an odd remainder.
 */
function PackagesTab({ catalogue, current, canBuy, onDone }) {
  const [asking, setAsking] = useState(null);

  const packages = catalogue.packages ?? [];
  const trial = packages.find((p) => p.isTrial);
  const paid = packages.filter((p) => !p.isTrial);

  if (packages.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={PackageIcon}
          title="No packages are on offer yet"
          description="Your account manager will add them."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {trial && catalogue.trialAvailable && (
        <Card>
          <CardBody className="flex flex-wrap items-center gap-3 py-3">
            <Sparkles className="size-5 shrink-0 text-brand-500" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">
                {trial.name} — {trial.trialDays} days, free
              </span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {trial.description ?? 'Starts immediately. One per school, and it ends on a date.'}
              </span>
            </span>

            {canBuy && (
              <StartTrialButton pkg={trial} onDone={onDone} />
            )}
          </CardBody>
        </Card>
      )}

      {trial && !catalogue.trialAvailable && !current && (
        <Alert variant="info">
          This school has already had its trial. Choose a package below to carry on.
        </Alert>
      )}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {paid.map((pkg) => (
          <li key={pkg.publicId}>
            <PackageCard
              pkg={pkg}
              isCurrent={pkg.code === catalogue.currentPackageCode}
              canBuy={canBuy}
              onAsk={() => setAsking(pkg)}
            />
          </li>
        ))}
      </ul>

      {asking && (
        <RequestDrawer
          pkg={asking}
          isRenewal={asking.code === catalogue.currentPackageCode}
          onClose={() => setAsking(null)}
          onDone={() => {
            setAsking(null);
            onDone?.();
          }}
        />
      )}
    </div>
  );
}

function StartTrialButton({ pkg, onDone }) {
  const dispatch = useDispatch();
  const start = useMutation(() =>
    billingApi.request({ packageId: pkg.publicId, term: pkg.options?.[0]?.term }),
  );

  const run = async () => {
    const result = await start.run();
    dispatch(
      addToast(
        result.ok
          ? { message: `Your ${pkg.trialDays}-day trial has started.`, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) onDone?.();
  };

  return (
    <Button icon={Sparkles} loading={start.loading} onClick={run}>
      Start the trial
    </Button>
  );
}

function PackageCard({ pkg, isCurrent, canBuy, onAsk }) {
  const cheapest = [...(pkg.options ?? [])].sort(
    (a, b) => a.netPaise / a.years - b.netPaise / b.years,
  )[0];

  return (
    <Card className="h-full">
      <CardBody className="flex h-full flex-col gap-3 py-4">
        <div className="flex flex-wrap items-start gap-2">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">
              {pkg.name}
            </span>
            {pkg.description && (
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                {pkg.description}
              </span>
            )}
          </span>
          {isCurrent && <Badge tone="ok">Your package</Badge>}
        </div>

        <p className="text-lg font-semibold tabular-nums text-gray-900 dark:text-gray-100">
          {formatPaise(pkg.pricePerYearPaise, pkg.currency)}
          <span className="ml-1 text-xs font-normal text-gray-500 dark:text-gray-400">
            a year
          </span>
        </p>

        <ul className="space-y-1 text-xs text-gray-600 dark:text-gray-300">
          <Limit label="students" value={pkg.limits?.maxStudents} />
          <Limit label="buses" value={pkg.limits?.maxBuses} />
          <Limit label="staff accounts" value={pkg.limits?.maxStaff} />
        </ul>

        {/* Every term, with what committing to it saves. */}
        <ul className="space-y-1">
          {(pkg.options ?? []).map((o) => (
            <li
              key={o.term}
              className="flex items-baseline justify-between gap-2 text-xs"
            >
              <span className="text-gray-600 dark:text-gray-300">
                {TERM_LABEL[o.term] ?? o.term}
              </span>
              <span className="tabular-nums text-gray-900 dark:text-gray-100">
                {formatPaise(o.netPaise, o.currency)}
                {o.discountPercent > 0 && (
                  <span className="ml-1 text-status-ok">−{o.discountPercent}%</span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-auto pt-1">
          {canBuy ? (
            <Button size="sm" variant="secondary" className="w-full" onClick={onAsk}>
              {isCurrent ? 'Renew this' : 'Ask for this'}
            </Button>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {cheapest ? `From ${formatPaise(cheapest.netPaise, cheapest.currency)}.` : ''} Ask an
              administrator to request it.
            </p>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

/** `null` is unlimited, which is a different statement from a limit of zero. */
function Limit({ label, value }) {
  return (
    <li>
      {value == null ? `Unlimited ${label}` : `Up to ${value} ${label}`}
    </li>
  );
}

/**
 * Ask for a package.
 *
 * The only things this sends are which package, which term, when they would
 * like it to start and a sentence. No price crosses the wire — the server
 * re-prices from the catalogue when it quotes, which is why a tampered body
 * has nothing to tamper with.
 */
function RequestDrawer({ pkg, isRenewal, onClose, onDone }) {
  const dispatch = useDispatch();

  const [term, setTerm] = useState(pkg.options?.[0]?.term ?? '');
  const [preferredStartOn, setPreferredStartOn] = useState('');
  const [notes, setNotes] = useState('');

  const ask = useMutation((body) => billingApi.request(body));
  const option = pkg.options?.find((o) => o.term === term);

  const submit = async () => {
    const result = await ask.run({
      packageId: pkg.publicId,
      term,
      preferredStartOn: preferredStartOn || undefined,
      notes: notes || undefined,
    });

    dispatch(
      addToast(
        result.ok
          ? {
              message: `Request ${result.data.number} sent. We will send you a quotation.`,
              variant: 'success',
            }
          : { message: result.error.message, variant: 'error' },
      ),
    );

    if (result.ok) onDone?.();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={isRenewal ? `Renew ${pkg.name}` : `Ask for ${pkg.name}`}
      description="We will send a quotation. Nothing is charged until you accept it."
    >
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Term
          </legend>

          <div className="space-y-2">
            {(pkg.options ?? []).map((o) => (
              <button
                key={o.term}
                type="button"
                onClick={() => setTerm(o.term)}
                aria-pressed={term === o.term}
                className={clsx(
                  'flex w-full items-center gap-3 rounded border px-3 py-2.5 text-left transition-colors',
                  term === o.term
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/40'
                    : 'border-gray-300 hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-700/40',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">
                    {TERM_LABEL[o.term] ?? o.term}
                  </span>
                  {o.discountPercent > 0 && (
                    <span className="block text-xs text-status-ok">
                      {o.discountPercent}% off {formatPaise(o.grossPaise, o.currency)}
                    </span>
                  )}
                </span>

                <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                  {formatPaise(o.netPaise, o.currency)}
                </span>

                {term === o.term && (
                  <Check className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
        </fieldset>

        <Input
          label="Preferred start date"
          type="date"
          value={preferredStartOn}
          onChange={(e) => setPreferredStartOn(e.target.value)}
          hint={
            isRenewal
              ? 'A renewal starts the day after your current term ends, so paying early costs you nothing.'
              : 'The term starts when your payment is confirmed.'
          }
        />

        <Textarea
          label="Anything we should know"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Billing address, a purchase-order process, a date you need it by…"
        />

        {option && (
          <div className="rounded border border-gray-200 px-3 py-2 text-sm dark:border-gray-700">
            <span className="text-gray-600 dark:text-gray-300">We will quote </span>
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {formatPaise(option.netPaise, option.currency)}
            </span>
            <span className="text-gray-600 dark:text-gray-300">
              {' '}
              for {option.years} year{option.years === 1 ? '' : 's'}, plus tax.
            </span>
          </div>
        )}

        <Button onClick={submit} loading={ask.loading} disabled={!term}>
          Send the request
        </Button>
      </div>
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Requests and quotations                                                    */
/* -------------------------------------------------------------------------- */

function RequestsTab({ requests, quotations, canBuy, onDone }) {
  const dispatch = useDispatch();
  const [po, setPo] = useState({});

  const accept = useMutation(({ id, purchaseOrderNumber }) =>
    billingApi.acceptQuotation(id, { purchaseOrderNumber }),
  );
  const withdraw = useMutation((id) => billingApi.withdrawRequest(id));

  const run = async (mutation, args, message) => {
    const result = await mutation(args);
    dispatch(
      addToast(
        result.ok
          ? { message, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) onDone?.();
  };

  if (requests.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={FileText}
          title="Nothing requested yet"
          description="Pick a package and ask for it; we will send a quotation back."
        />
      </Card>
    );
  }

  const quotationFor = (request) =>
    quotations.find((q) => q._id === request.quotationId || q.publicId === request.quotationId);

  return (
    <ul className="space-y-3">
      {requests.map((request) => {
        const quotation = quotationFor(request);

        return (
          <li key={request.publicId}>
            <Card>
              <CardBody className="space-y-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm text-gray-900 dark:text-gray-100">
                    {request.number}
                  </span>
                  <Badge tone={REQUEST_STATUS_TONE[request.status] ?? 'idle'}>
                    {REQUEST_STATUS_LABEL[request.status] ?? request.status}
                  </Badge>

                  <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">
                    {request.createdAt
                      ? format(new Date(request.createdAt), 'd MMM yyyy')
                      : ''}
                  </span>
                </div>

                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {request.quoted?.packageName ?? request.packageId?.name ?? 'A package'} ·{' '}
                  {TERM_LABEL[request.term] ?? request.term}
                  {request.quoted ? ` · ${formatPaise(request.quoted.netPaise)}` : ''}
                </p>

                {request.rejectedReason && (
                  <Alert variant="error">{request.rejectedReason}</Alert>
                )}

                {/*
                  The one step the school takes between quote and invoice.
                  Gated on the **request** being quoted, not just on the
                  quotation being sent: a rejected request whose quotation
                  was still `SENT` used to offer this form, and accepting it
                  went nowhere because invoicing reads the request.
                */}
                {canBuy && request.status === 'QUOTED' && quotation?.status === 'SENT' && (
                  <div className="rounded border border-gray-200 px-3 py-2.5 dark:border-gray-700">
                    <p className="text-sm text-gray-900 dark:text-gray-100">
                      Quotation {quotation.number} —{' '}
                      <span className="font-semibold tabular-nums">
                        {formatPaise(quotation.totalPaise, quotation.currency)}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {quotation.validUntil
                        ? `Valid until ${format(new Date(quotation.validUntil), 'd MMM yyyy')}. `
                        : ''}
                      Accepting it is a commitment to pay; it does not charge you.
                    </p>

                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <Input
                        label="Your purchase-order number"
                        wrapperClassName="flex-1 min-w-48"
                        value={po[quotation.publicId] ?? ''}
                        onChange={(e) =>
                          setPo((p) => ({ ...p, [quotation.publicId]: e.target.value }))
                        }
                        placeholder="PO-2026-5512"
                        hint="It is carried onto the invoice, which is what your accounts office will ask for."
                      />
                      <Button
                        size="sm"
                        disabled={!po[quotation.publicId]}
                        loading={accept.loading}
                        onClick={() =>
                          run(
                            accept.run,
                            {
                              id: quotation.publicId,
                              purchaseOrderNumber: po[quotation.publicId],
                            },
                            `${quotation.number} accepted. Your invoice is on its way.`,
                          )
                        }
                      >
                        Accept it
                      </Button>
                    </div>
                  </div>
                )}

                {/*
                  Up to acceptance, and not after: accepting carries a
                  purchase-order number and an invoice follows it.
                */}
                {canBuy && ['SUBMITTED', 'QUOTED'].includes(request.status) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={withdraw.loading}
                    onClick={() =>
                      run(withdraw.run, request.publicId, `${request.number} withdrawn.`)
                    }
                  >
                    Withdraw it
                  </Button>
                )}
              </CardBody>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */
/* Invoices and payments                                                      */
/* -------------------------------------------------------------------------- */

function InvoicesTab({ invoices, payments, onDone }) {
  const { can } = usePermission();
  const [paying, setPaying] = useState(null);

  if (invoices.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={CreditCard}
          title="No invoices yet"
          description="Invoices appear here once a quotation has been accepted."
        />
      </Card>
    );
  }

  const paymentsFor = (invoice) =>
    payments.filter(
      (p) => p.invoiceId?.number === invoice.number || p.invoiceId === invoice._id,
    );

  return (
    <>
      <ul className="space-y-3">
        {invoices.map((invoice) => {
          const mine = paymentsFor(invoice);
          const outstanding = Math.max(
            0,
            (invoice.totalPaise ?? 0) - (invoice.amountPaidPaise ?? 0),
          );
          const settled = invoice.status === 'PAID' || invoice.status === 'VOID';

          return (
            <li key={invoice.publicId}>
              <Card>
                <CardBody className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm text-gray-900 dark:text-gray-100">
                      {invoice.number}
                    </span>
                    <Badge tone={INVOICE_STATUS_TONE[invoice.status] ?? 'idle'}>
                      {INVOICE_STATUS_LABEL[invoice.status] ?? invoice.status}
                    </Badge>

                    <span className="ml-auto text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                      {formatPaise(invoice.totalPaise, invoice.currency)}
                    </span>
                  </div>

                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {invoice.issuedAt ? format(new Date(invoice.issuedAt), 'd MMM yyyy') : ''}
                    {invoice.dueOn
                      ? ` · due ${format(new Date(invoice.dueOn), 'd MMM yyyy')}`
                      : ''}
                    {invoice.purchaseOrderNumber ? ` · PO ${invoice.purchaseOrderNumber}` : ''}
                    {invoice.amountPaidPaise > 0 && !settled
                      ? ` · ${formatPaise(invoice.amountPaidPaise)} received`
                      : ''}
                  </p>

                  {mine.length > 0 && (
                    <ul className="space-y-1">
                      {mine.map((payment) => (
                        <li
                          key={payment.publicId}
                          className="flex flex-wrap items-center gap-2 text-xs"
                        >
                          <Badge tone={PAYMENT_STATUS_TONE[payment.status] ?? 'idle'}>
                            {PAYMENT_STATUS_LABEL[payment.status] ?? payment.status}
                          </Badge>
                          <span className="font-mono text-gray-600 dark:text-gray-300">
                            {payment.reference}
                          </span>
                          <span className="tabular-nums text-gray-600 dark:text-gray-300">
                            {formatPaise(payment.amountPaise, payment.currency)}
                          </span>
                          {payment.rejectedReason && (
                            <span className="w-full text-status-danger">
                              {payment.rejectedReason}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {!settled && outstanding > 0 && can(P.PAYMENT_DECLARE) && (
                    <Button
                      size="sm"
                      icon={Receipt}
                      variant="secondary"
                      onClick={() => setPaying({ invoice, outstanding })}
                    >
                      I have paid this
                    </Button>
                  )}
                </CardBody>
              </Card>
            </li>
          );
        })}
      </ul>

      {paying && (
        <DeclarePaymentDrawer
          invoice={paying.invoice}
          outstanding={paying.outstanding}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            onDone?.();
          }}
        />
      )}
    </>
  );
}

/**
 * `SA-25`. Tell them a transfer was made.
 *
 * The wording of this form matters more than it looks. It must not read as
 * "pay now", because nothing here takes money and nothing here settles the
 * invoice — it records a claim with a reference somebody at the platform
 * will look for on a bank statement. A school that thinks it has paid and
 * has not is a support call and, eventually, a suspended account.
 */
/** `2026-10-30` in the viewer's own timezone, for a `<input type="date">`. */
function localToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function DeclarePaymentDrawer({ invoice, outstanding, onClose, onDone }) {
  const dispatch = useDispatch();

  const [amount, setAmount] = useState(String(outstanding / 100));
  const [method, setMethod] = useState('BANK_TRANSFER');
  const [reference, setReference] = useState('');
  /*
   * Today where the person is, not today in UTC.
   *
   * `toISOString().slice(0, 10)` is the obvious spelling and is wrong for
   * everybody east of Greenwich after their afternoon: it offered an Indian
   * school yesterday's date as the day they paid, which somebody would
   * eventually submit without reading.
   */
  const [paidOn, setPaidOn] = useState(() => localToday());
  const [notes, setNotes] = useState('');

  const declare = useMutation((body) => billingApi.declarePayment(invoice.publicId, body));

  const submit = async () => {
    const result = await declare.run({
      // Rupees on the form, paise on the wire — the only place the two meet.
      amountPaise: Math.round(Number(amount) * 100),
      method,
      reference: reference.trim(),
      paidOn,
      notes: notes || undefined,
    });

    dispatch(
      addToast(
        result.ok
          ? {
              message: `Recorded. We will confirm ${result.data.number} once the money reaches us.`,
              variant: 'success',
            }
          : { message: result.error.message, variant: 'error' },
      ),
    );

    if (result.ok) onDone?.();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Record a payment for ${invoice.number}`}
      description="This tells us to look for it. It does not settle the invoice by itself."
    >
      <div className="space-y-4">
        <Alert variant="info">
          {formatPaise(outstanding, invoice.currency)} is outstanding. We will confirm against our
          bank statement, and your subscription starts from the day we do.
        </Alert>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Amount (₹)"
            type="number"
            inputMode="decimal"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Select
            label="How you paid"
            required
            options={PAYMENT_METHODS}
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          />
        </div>

        <Input
          label="Reference"
          required
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="UTR, cheque number or transaction id"
          hint="Something we can find on a bank statement. Without it we cannot match the payment."
        />

        <Input
          label="Date you paid"
          type="date"
          required
          value={paidOn}
          onChange={(e) => setPaidOn(e.target.value)}
        />

        <Textarea
          label="Notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <Button
          onClick={submit}
          loading={declare.loading}
          disabled={!reference.trim() || !amount || Number(amount) <= 0}
        >
          Record it
        </Button>
      </div>
    </Drawer>
  );
}

export default SchoolBillingPage;
