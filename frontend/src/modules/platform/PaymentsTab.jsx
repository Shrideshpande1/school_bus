import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format, formatDistanceToNow } from 'date-fns';
import { Ban, CheckCircle2, Landmark } from 'lucide-react';

import { platformBilling as api } from '../../api/resources.js';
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
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Tabs,
  Textarea,
} from '../../components/ui/index.js';
import {
  formatPaise,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUS_TONE,
} from '../billing/billingLook.js';

/**
 * Payments (`SA-25`).
 *
 * The tab where money becomes real. A school declaring a transfer writes a
 * row here and nothing else happens: the invoice is untouched, no term
 * starts, and the school's access is what it was a moment earlier. Somebody
 * with `payment.confirm` looks at a bank statement, finds the reference, and
 * presses one button — and that button is what settles the invoice and
 * starts the subscription.
 *
 * **Everything about this screen is built around that one line.** The
 * reference is the largest thing on each row, because it is what an operator
 * is matching against. The amount the school *claims* is shown next to a
 * field for what actually arrived, because banks take charges and people
 * transpose digits. And rejecting is as easy as confirming, because an
 * operator who cannot find the money needs somewhere to put that fact other
 * than leaving the row alone forever.
 */
const PANEL_ID = 'platform-payments-panel';

export function PaymentsTab() {
  const [status, setStatus] = useState('DECLARED');

  const tabs = [
    { value: 'DECLARED', label: 'Awaiting confirmation' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'REJECTED', label: 'Not matched' },
  ];

  return (
    <div className="space-y-3">
      <Tabs
        tabs={tabs}
        value={status}
        onChange={setStatus}
        label="Payments"
        panelId={PANEL_ID}
      />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${status}`} tabIndex={-1}>
        <PaymentList status={status} />
      </div>
    </div>
  );
}

function PaymentList({ status }) {
  const dispatch = useDispatch();
  const { can } = usePermission();

  const [confirming, setConfirming] = useState(null);
  const [rejecting, setRejecting] = useState(null);

  const fetcher = useCallback(() => api.payments({ status, limit: 200 }), [status]);
  const { data, loading, error, reload } = useRecord(fetcher, `payments-${status}`);

  const reject = useMutation(({ id, reason }) => api.rejectPayment(id, reason));

  if (loading && !data) return <LoadingState label="Loading payments…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];
  const mayConfirm = can(P.PAYMENT_CONFIRM);

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Landmark}
          title={
            status === 'DECLARED'
              ? 'Nothing waiting to be confirmed'
              : status === 'CONFIRMED'
                ? 'No confirmed payments yet'
                : 'Nothing has been rejected'
          }
          description={
            status === 'DECLARED'
              ? 'A school recording a transfer against an invoice appears here.'
              : undefined
          }
        />
      </Card>
    );
  }

  const total = items.reduce(
    (sum, p) => sum + (p.confirmedAmountPaise ?? p.amountPaise ?? 0),
    0,
  );

  const runReject = async (reason) => {
    const result = await reject.run({ id: rejecting.publicId, reason });
    dispatch(
      addToast(
        result.ok
          ? { message: `${rejecting.number} marked as not matched.`, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      setRejecting(null);
      reload();
    }
  };

  return (
    <div className="space-y-3">
      <Card>
        <CardBody className="py-2.5 text-sm text-gray-600 dark:text-gray-300">
          {items.length} payment{items.length === 1 ? '' : 's'} ·{' '}
          <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            {formatPaise(total)}
          </span>
          {status === 'DECLARED' && ' claimed and not yet checked'}
        </CardBody>
      </Card>

      <ul className="space-y-2">
        {items.map((payment) => (
          <li key={payment.publicId}>
            <Card>
              <CardBody className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                      {payment.schoolId?.name ?? 'A school'}
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      <span className="font-mono">{payment.number}</span>
                      {payment.invoiceId?.number ? ` · for ${payment.invoiceId.number}` : ''}
                      {' · '}
                      {payment.method?.toLowerCase().replace('_', ' ')}
                      {payment.paidOn
                        ? ` · paid ${format(new Date(payment.paidOn), 'd MMM yyyy')}`
                        : ''}
                    </span>
                  </span>

                  <Badge tone={PAYMENT_STATUS_TONE[payment.status] ?? 'idle'}>
                    {PAYMENT_STATUS_LABEL[payment.status] ?? payment.status}
                  </Badge>

                  <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                    {formatPaise(payment.confirmedAmountPaise ?? payment.amountPaise, payment.currency)}
                  </span>
                </div>

                {/*
                  The reference is what the whole screen is for: it is the
                  string an operator searches a bank statement for.
                */}
                <p className="font-mono text-sm text-gray-900 dark:text-gray-100">
                  {payment.reference}
                </p>

                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Declared{' '}
                  {payment.declaredAt
                    ? formatDistanceToNow(new Date(payment.declaredAt), { addSuffix: true })
                    : ''}
                  {payment.invoiceId?.totalPaise
                    ? ` · invoice ${formatPaise(payment.invoiceId.totalPaise)}`
                    : ''}
                </p>

                {payment.notes && (
                  <p className="rounded bg-gray-50 px-2 py-1.5 text-xs text-gray-700 dark:bg-gray-700/40 dark:text-gray-200">
                    {payment.notes}
                  </p>
                )}

                {payment.rejectedReason && (
                  <Alert variant="error">{payment.rejectedReason}</Alert>
                )}

                {payment.status === 'DECLARED' && mayConfirm && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      icon={CheckCircle2}
                      onClick={() => setConfirming(payment)}
                    >
                      Confirm it
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Ban}
                      onClick={() => setRejecting(payment)}
                    >
                      Could not match it
                    </Button>
                  </div>
                )}

                {payment.status === 'DECLARED' && !mayConfirm && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Confirming a payment needs the <code>payment.confirm</code> permission.
                  </p>
                )}
              </CardBody>
            </Card>
          </li>
        ))}
      </ul>

      {confirming && (
        <ConfirmDrawer
          payment={confirming}
          onClose={() => setConfirming(null)}
          onDone={() => {
            setConfirming(null);
            reload();
          }}
        />
      )}

      {rejecting && (
        <RejectDrawer
          payment={rejecting}
          loading={reject.loading}
          onClose={() => setRejecting(null)}
          onConfirm={runReject}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The most consequential button in the billing subsystem.
 *
 * Confirming settles the invoice and, if that settles it in full, starts the
 * school's term there and then — so the drawer says exactly that before the
 * button, rather than after. The amount defaults to what the school claimed
 * and is editable, because what a school says it sent and what reached the
 * account are different numbers often enough to matter.
 */
function ConfirmDrawer({ payment, onClose, onDone }) {
  const dispatch = useDispatch();

  const [amount, setAmount] = useState(String((payment.amountPaise ?? 0) / 100));

  const confirm = useMutation((body) => api.confirmPayment(payment.publicId, body));

  const declared = payment.amountPaise ?? 0;
  const entered = Math.round(Number(amount) * 100);
  const differs = Number.isFinite(entered) && entered !== declared;

  const submit = async () => {
    const result = await confirm.run(differs ? { amountPaise: entered } : {});

    if (!result.ok) {
      dispatch(addToast({ message: result.error.message, variant: 'error' }));
      return;
    }

    const { invoice, subscription, activationPending } = result.data;

    dispatch(
      addToast({
        message: activationPending
          ? `${payment.number} confirmed, but the term did not start. Use "Activate a paid one" on the request.`
          : subscription
            ? `${payment.number} confirmed. ${invoice.number} is settled and the subscription is active.`
            : `${payment.number} confirmed.`,
        variant: activationPending ? 'error' : 'success',
      }),
    );

    onDone?.();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Confirm ${payment.number}`}
      description={`${payment.schoolId?.name ?? 'A school'} · ${payment.reference}`}
    >
      <div className="space-y-4">
        <Alert variant="warning" title="Only confirm what you can see">
          This settles {payment.invoiceId?.number ?? 'the invoice'} and, if that clears it in
          full, starts the school's subscription from today. Check the reference against the bank
          statement first — nothing downstream asks again.
        </Alert>

        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-gray-500 dark:text-gray-400">They say they sent</dt>
            <dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {formatPaise(declared, payment.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500 dark:text-gray-400">The invoice is for</dt>
            <dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {payment.invoiceId?.totalPaise
                ? formatPaise(payment.invoiceId.totalPaise, payment.currency)
                : '—'}
            </dd>
          </div>
        </dl>

        <Input
          label="What actually arrived (₹)"
          type="number"
          inputMode="decimal"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          hint={
            differs
              ? 'This differs from what the school declared. The figure you enter is the one credited.'
              : 'Change it if the bank took charges or the figure is different.'
          }
        />

        <Button
          icon={CheckCircle2}
          onClick={submit}
          loading={confirm.loading}
          disabled={!Number.isFinite(entered) || entered <= 0}
        >
          Confirm {formatPaise(entered, payment.currency)} received
        </Button>
      </div>
    </Drawer>
  );
}

function RejectDrawer({ payment, loading, onClose, onConfirm }) {
  const [reason, setReason] = useState('');

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Could not match ${payment.number}`}
      description="The school is told the reason and can record it again with a corrected reference."
    >
      <div className="space-y-4">
        <Textarea
          label="What to tell them"
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="No transfer with that reference reached the account on or around that date."
        />

        <Button
          variant="danger"
          icon={Ban}
          disabled={!reason.trim()}
          loading={loading}
          onClick={() => onConfirm(reason.trim())}
        >
          Mark it unmatched
        </Button>
      </div>
    </Drawer>
  );
}

export default PaymentsTab;
