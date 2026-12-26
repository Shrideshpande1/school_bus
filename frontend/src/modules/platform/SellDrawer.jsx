import { useCallback, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import clsx from 'clsx';
import { FileText, Receipt, ShoppingCart } from 'lucide-react';

import { platformBilling as api } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Drawer,
  Input,
  LoadingState,
  Select,
  Tabs,
  Textarea,
} from '../../components/ui/index.js';
import {
  daysUntil,
  formatPaise,
  EXPIRY_ACTIONS,
  SUBSCRIPTION_STATUS_LABEL,
  SUBSCRIPTION_STATUS_TONE,
  TERM_LABEL,
} from '../billing/billingLook.js';

/**
 * The middle of the sale (`SA-19`, `SA-20`).
 *
 * Opened from a school's row, because a sale belongs to a school rather than
 * to the catalogue. Three steps in the order they actually happen: put the
 * school on a package, offer a price, turn the accepted offer into an
 * invoice.
 *
 * **This existed as an API with no way in.** The catalogue could be built and
 * an invoice chased, but nothing in the product could put a school on a
 * package — which made `SA-19` and `SA-20` endpoints with tests rather than
 * features, and they were marked done anyway. This is the screen that makes
 * the claim true.
 */
const PANEL_ID = 'sell-panel';

export function SellDrawer({ school, onClose, onDone }) {
  const [tab, setTab] = useState('plan');

  const fetcher = useCallback(
    () =>
      Promise.all([
        api.subscriptionFor(school._id).catch(() => ({ current: null, history: [] })),
        api.packages({}).catch(() => []),
        api.quotations({ schoolId: school._id }).catch(() => []),
      ]),
    [school._id],
  );

  const { data, loading, error, reload } = useRecord(fetcher, school._id);

  const [subscription = { current: null, history: [] }, packages = [], quotations = []] =
    data ?? [];

  const tabs = [
    { value: 'plan', label: 'Package' },
    { value: 'quote', label: 'Quotation' },
    { value: 'invoice', label: 'Invoice' },
  ];

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Billing — ${school.name}`}
      description="Put them on a package, quote for it, invoice it"
      size="lg"
    >
      {loading && !data ? (
        <LoadingState label="Loading this school's billing…" />
      ) : error ? (
        <Alert variant="error">{error.message}</Alert>
      ) : (
        <div className="space-y-4">
          <CurrentPlan subscription={subscription.current} />

          <Tabs tabs={tabs} value={tab} onChange={setTab} label="Billing steps" panelId={PANEL_ID} />

          <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
            {tab === 'plan' && (
              <PlanStep
                school={school}
                packages={packages}
                current={subscription.current}
                onDone={() => {
                  reload();
                  onDone?.();
                }}
              />
            )}

            {tab === 'quote' && (
              <QuoteStep
                school={school}
                subscription={subscription.current}
                quotations={quotations}
                onDone={reload}
              />
            )}

            {tab === 'invoice' && (
              <InvoiceStep
                school={school}
                subscription={subscription.current}
                quotations={quotations}
                onDone={reload}
              />
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */

function CurrentPlan({ subscription }) {
  if (!subscription) {
    return (
      <Alert variant="info" title="No package on this school">
        Everything is available while nothing has been sold — limits only start once a package is
        on them.
      </Alert>
    );
  }

  const left = daysUntil(subscription.endsOn);

  return (
    <div className="rounded border border-gray-200 px-3 py-2.5 dark:border-gray-700">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {subscription.packageName}
        </span>
        <Badge tone={SUBSCRIPTION_STATUS_TONE[subscription.status] ?? 'idle'}>
          {SUBSCRIPTION_STATUS_LABEL[subscription.status] ?? subscription.status}
        </Badge>
        {left != null && left <= 30 && (
          <Badge tone={left < 0 ? 'danger' : 'warn'}>
            {left < 0 ? 'Lapsed' : `${left} days left`}
          </Badge>
        )}
        <span className="ml-auto text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
          {formatPaise(subscription.netPaise, subscription.currency)}
        </span>
      </div>

      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
        {TERM_LABEL[subscription.term] ?? subscription.term}
        {subscription.startsOn
          ? ` · ${format(new Date(subscription.startsOn), 'd MMM yyyy')}`
          : ''}
        {subscription.endsOn ? ` – ${format(new Date(subscription.endsOn), 'd MMM yyyy')}` : ''}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** `SA-19`. Put them on a package. */
function PlanStep({ school, packages, current, onDone }) {
  const dispatch = useDispatch();

  const [packageId, setPackageId] = useState('');
  const [term, setTerm] = useState('');
  const [startsOn, setStartsOn] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [trial, setTrial] = useState(false);
  const [expiryAction, setExpiryAction] = useState('GRACE');
  const [notes, setNotes] = useState('');
  const [quote, setQuote] = useState(null);

  const chosen = packages.find((p) => p.publicId === packageId);

  /*
   * The price comes from the server rather than being recomputed here. The
   * drawer that builds a package does its own arithmetic to preview a term;
   * this one is about to *sell*, so the figure on screen has to be the figure
   * the sale will use.
   */
  useEffect(() => {
    let live = true;
    if (!packageId) {
      setQuote(null);
      return undefined;
    }

    api
      .quote(packageId)
      .then((q) => live && setQuote(q))
      .catch(() => live && setQuote(null));

    return () => {
      live = false;
    };
  }, [packageId]);

  const option = quote?.options?.find((o) => o.term === term);

  const sell = useMutation((body) => api.subscribe(school._id, body));

  const submit = async () => {
    const result = await sell.run({
      packageId,
      term,
      startsOn,
      trial,
      expiryAction,
      notes: notes || undefined,
    });

    if (result.ok) {
      dispatch(
        addToast({
          message: trial
            ? `${school.name} is on a trial of ${chosen?.name ?? 'the package'}.`
            : `${school.name} is on ${chosen?.name ?? 'the package'}.`,
          variant: 'success',
        }),
      );
      onDone?.();
      return;
    }

    dispatch(addToast({ message: result.error.message, variant: 'error' }));
  };

  if (packages.length === 0) {
    return (
      <Alert variant="warning" title="Nothing to sell yet">
        Build a package in Billing → Catalogue first.
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      {current && (
        <Alert variant="warning">
          {school.name} is already on {current.packageName}. Selling another replaces it — the old
          one is kept as history, not deleted.
        </Alert>
      )}

      <Select
        label="Package"
        required
        placeholder="Choose a package"
        options={packages.map((p) => ({ value: p.publicId, label: p.name }))}
        value={packageId}
        onChange={(e) => {
          setPackageId(e.target.value);
          setTerm('');
        }}
      />

      {/* Terms, priced by the server. Tapping one is the price it sells at. */}
      {quote && (
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Term
          </legend>

          <div className="space-y-2">
            {quote.options.map((o) => (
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
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Starts on"
          type="date"
          required
          value={startsOn}
          onChange={(e) => setStartsOn(e.target.value)}
          hint="The end date follows from the term."
        />
        <Select
          label="When the term runs out"
          options={EXPIRY_ACTIONS}
          value={expiryAction}
          onChange={(e) => setExpiryAction(e.target.value)}
          hint="Never deletion. Suspending makes the school read-only."
        />
      </div>

      <Checkbox
        label="Sell this as a trial"
        hint={
          chosen?.trialDays
            ? `${chosen.trialDays} days, no money on it. It appears in the same list as everything else, so somebody notices when it ends.`
            : 'No money on it, and it ends on a date.'
        }
        checked={trial}
        onChange={(e) => setTrial(e.target.checked)}
      />

      <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

      {option && !trial && (
        <div className="rounded border border-gray-200 px-3 py-2 text-sm dark:border-gray-700">
          <span className="text-gray-600 dark:text-gray-300">
            {school.name} will owe{' '}
          </span>
          <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            {formatPaise(option.netPaise, option.currency)}
          </span>
          <span className="text-gray-600 dark:text-gray-300">
            {' '}
            for {option.years} year{option.years === 1 ? '' : 's'}.
          </span>
        </div>
      )}

      <Button
        icon={ShoppingCart}
        onClick={submit}
        loading={sell.loading}
        disabled={!packageId || !term}
      >
        {!packageId || !term ? 'Choose a package and a term' : trial ? 'Start the trial' : 'Sell it'}
      </Button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * `SA-20`. Offer a price, and record the purchase order it comes back with.
 *
 * The PO is captured on acceptance rather than at issue because it does not
 * exist before then — a procurement office raises it *in response to* a
 * quotation, which is the whole reason this step comes before the invoice.
 */
function QuoteStep({ school, subscription, quotations, onDone }) {
  const dispatch = useDispatch();

  const [taxRatePercent, setTaxRatePercent] = useState('18');
  const [notes, setNotes] = useState('');
  const [po, setPo] = useState({});

  const create = useMutation(() =>
    api.createQuotation(school._id, {
      subscriptionId: subscription?.publicId,
      taxRatePercent: Number(taxRatePercent) || 0,
      notes: notes || undefined,
    }),
  );

  const accept = useMutation(({ id, purchaseOrderNumber }) =>
    api.acceptQuotation(id, { purchaseOrderNumber }),
  );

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

  return (
    <div className="space-y-4">
      {!subscription ? (
        <Alert variant="warning" title="No package on this school yet">
          A quotation is raised against what they are buying. Put them on a package first.
        </Alert>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Tax rate (%)"
              type="number"
              inputMode="decimal"
              value={taxRatePercent}
              onChange={(e) => setTaxRatePercent(e.target.value)}
            />
            <Input
              label="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anything the school's finance office needs"
            />
          </div>

          <Button
            icon={FileText}
            onClick={() => run(create.run, undefined, 'Quotation raised.')}
            loading={create.loading}
          >
            Raise a quotation
          </Button>
        </>
      )}

      {quotations.length > 0 && (
        <ul className="space-y-2">
          {quotations.map((q) => (
            <li
              key={q.publicId}
              className="rounded border border-gray-200 px-3 py-2.5 dark:border-gray-700"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm text-gray-900 dark:text-gray-100">
                  {q.number}
                </span>
                <Badge tone={q.status === 'ACCEPTED' ? 'ok' : 'warn'}>{q.status}</Badge>
                <span className="ml-auto text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                  {formatPaise(q.totalPaise, q.currency)}
                </span>
              </div>

              {q.purchaseOrderNumber ? (
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  PO {q.purchaseOrderNumber} · carried onto the invoice
                </p>
              ) : (
                q.status !== 'ACCEPTED' && (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <Input
                      label="Their purchase-order number"
                      wrapperClassName="flex-1 min-w-48"
                      value={po[q.publicId] ?? ''}
                      onChange={(e) => setPo((p) => ({ ...p, [q.publicId]: e.target.value }))}
                      placeholder="PO-2026-5512"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!po[q.publicId]}
                      loading={accept.loading}
                      onClick={() =>
                        run(
                          accept.run,
                          { id: q.publicId, purchaseOrderNumber: po[q.publicId] },
                          `${q.number} accepted.`,
                        )
                      }
                    >
                      Accepted
                    </Button>
                  </div>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** Turn an accepted quotation — or the subscription itself — into an invoice. */
function InvoiceStep({ school, subscription, quotations, onDone }) {
  const dispatch = useDispatch();

  const accepted = quotations.filter((q) => q.status === 'ACCEPTED' && !q.invoiceId);
  const [quotationId, setQuotationId] = useState('');

  const create = useMutation(() =>
    api.createInvoice(school._id, {
      quotationId: quotationId || undefined,
      subscriptionId: quotationId ? undefined : subscription?.publicId,
    }),
  );

  const submit = async () => {
    const result = await create.run();
    dispatch(
      addToast(
        result.ok
          ? { message: `Invoice ${result.data.number} raised.`, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) onDone?.();
  };

  if (!subscription && accepted.length === 0) {
    return (
      <Alert variant="warning" title="Nothing to invoice">
        An invoice needs a subscription or an accepted quotation behind it.
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      {accepted.length > 0 ? (
        <Select
          label="From an accepted quotation"
          placeholder="Invoice the subscription directly"
          options={accepted.map((q) => ({
            value: q.publicId,
            label: `${q.number} — ${formatPaise(q.totalPaise, q.currency)}${
              q.purchaseOrderNumber ? ` (PO ${q.purchaseOrderNumber})` : ''
            }`,
          }))}
          value={quotationId}
          onChange={(e) => setQuotationId(e.target.value)}
          hint="The purchase-order number is carried onto the invoice."
        />
      ) : (
        <Alert variant="info">
          No accepted quotation waiting. This will invoice the subscription directly, with no
          purchase-order number on it.
        </Alert>
      )}

      <Button icon={Receipt} onClick={submit} loading={create.loading}>
        Raise the invoice
      </Button>
    </div>
  );
}

export default SellDrawer;
