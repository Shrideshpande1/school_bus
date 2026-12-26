import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format } from 'date-fns';
import { Ban, CheckCircle2, Plus, Receipt } from 'lucide-react';

import { platformBilling as api } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Tabs,
} from '../../components/ui/index.js';
import { PackageDrawer } from './PackageDrawer.jsx';
import { RequestsTab } from './RequestsTab.jsx';
import { PaymentsTab } from './PaymentsTab.jsx';
import {
  daysUntil,
  formatPaise,
  INVOICE_STATUS_LABEL,
  INVOICE_STATUS_TONE,
  SUBSCRIPTION_STATUS_LABEL,
  SUBSCRIPTION_STATUS_TONE,
  TERM_LABEL,
} from '../billing/billingLook.js';

/**
 * The platform's billing plane (`SA-08`, `SA-11`, `SA-18`, `SA-24`, `SA-25`).
 *
 * Five tabs, in the order the work happens — and the order matters, because
 * this is a pipeline rather than five lists:
 *
 *   **Requests** is the queue: schools asking to buy something. It opens
 *   first, because a request nobody has answered is the only thing on this
 *   screen with somebody waiting at the other end of it.
 *
 *   **Payments** is where money becomes real. Separate from everything else
 *   and behind its own permission, because confirming a transfer is what
 *   starts a term.
 *
 *   **Subscriptions** is who is on what and whose term is running out.
 *   **Catalogue** is what can be sold. **Invoices** is what is owed.
 */
const PANEL_ID = 'platform-billing-panel';

export function BillingTab() {
  const [tab, setTab] = useState('requests');

  const tabs = [
    { value: 'requests', label: 'Requests' },
    { value: 'payments', label: 'Payments' },
    { value: 'subscriptions', label: 'Subscriptions' },
    { value: 'packages', label: 'Catalogue' },
    { value: 'invoices', label: 'Invoices' },
  ];

  return (
    <div className="space-y-4">
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Billing" panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {tab === 'requests' && <RequestsTab />}
        {tab === 'payments' && <PaymentsTab />}
        {tab === 'subscriptions' && <Subscriptions />}
        {tab === 'packages' && <Packages />}
        {tab === 'invoices' && <Invoices />}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Subscriptions() {
  const fetcher = useCallback(() => api.subscriptions({ limit: 200 }), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'subscriptions');

  if (loading && !data) return <LoadingState label="Loading subscriptions…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];
  // Soonest to lapse first: that is the only reason to open this list.
  const expiring = items.filter((s) => {
    const left = daysUntil(s.endsOn);
    return s.status !== 'CANCELLED' && left != null && left <= 30;
  });

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Receipt}
          title="Nobody is on a package yet"
          description="Create a package in the catalogue, then sell one from a school's own page."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {expiring.length > 0 && (
        <Card>
          <CardBody className="py-2.5 text-sm text-status-warn">
            {expiring.length} subscription{expiring.length === 1 ? '' : 's'} end within a month.
          </CardBody>
        </Card>
      )}

      <ul className="space-y-2">
        {items.map((subscription) => {
          const left = daysUntil(subscription.endsOn);

          return (
            <li key={subscription.publicId}>
              <Card>
                <CardBody className="flex flex-wrap items-center gap-2 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                      {subscription.schoolId?.name ?? 'A school'}
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {subscription.packageName} · {TERM_LABEL[subscription.term] ?? subscription.term}
                      {subscription.endsOn
                        ? ` · ends ${format(new Date(subscription.endsOn), 'd MMM yyyy')}`
                        : ''}
                    </span>
                  </span>

                  {left != null && left <= 30 && subscription.status !== 'CANCELLED' && (
                    <Badge tone={left < 0 ? 'danger' : 'warn'}>
                      {left < 0 ? 'Lapsed' : `${left} days`}
                    </Badge>
                  )}

                  <Badge tone={SUBSCRIPTION_STATUS_TONE[subscription.status] ?? 'idle'}>
                    {SUBSCRIPTION_STATUS_LABEL[subscription.status] ?? subscription.status}
                  </Badge>

                  <span className="w-24 text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                    {formatPaise(subscription.netPaise, subscription.currency)}
                  </span>
                </CardBody>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Packages() {
  const [editing, setEditing] = useState(null);

  const fetcher = useCallback(() => api.packages({ includeInactive: true }), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'packages');

  if (loading && !data) return <LoadingState label="Loading the catalogue…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" icon={Plus} onClick={() => setEditing({})}>
          Add a package
        </Button>
      </div>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Receipt}
            title="Nothing to sell yet"
            description="A package is a name, a price per year, and the terms it is offered on."
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((pkg) => (
            <li key={pkg.publicId}>
              <Card>
                <CardBody className="flex flex-wrap items-center gap-2 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {pkg.name}
                      </span>
                      {!pkg.isActive && <Badge tone="idle">Withdrawn</Badge>}
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {formatPaise(pkg.pricePerYearPaise, pkg.currency)} a year ·{' '}
                      {pkg.terms.map((t) => TERM_LABEL[t.term] ?? t.term).join(', ')}
                      {pkg.limits?.maxStudents ? ` · up to ${pkg.limits.maxStudents} students` : ''}
                    </span>
                  </span>

                  <Button size="sm" variant="secondary" onClick={() => setEditing(pkg)}>
                    Edit
                  </Button>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <PackageDrawer
          pkg={editing.publicId ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Invoices() {
  const dispatch = useDispatch();
  const [voiding, setVoiding] = useState(null);

  const fetcher = useCallback(() => api.invoices({}), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'invoices');

  const pay = useMutation((id) => api.payInvoice(id, { method: 'BANK_TRANSFER' }));
  const voidIt = useMutation((id) => api.voidInvoice(id, 'Withdrawn by the platform.'));

  if (loading && !data) return <LoadingState label="Loading invoices…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  const run = async (mutation, id, message) => {
    const result = await mutation(id);
    dispatch(
      addToast(
        result.ok
          ? { message, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      setVoiding(null);
      reload();
    }
  };

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Receipt}
          title="No invoices raised"
          description="Raise one against a school's subscription, or from an accepted quotation."
        />
      </Card>
    );
  }

  return (
    <>
      <ul className="space-y-2">
        {items.map((invoice) => (
          <li key={invoice.publicId}>
            <Card>
              <CardBody className="flex flex-wrap items-center gap-2 py-3">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm text-gray-900 dark:text-gray-100">
                      {invoice.number}
                    </span>
                    <Badge tone={INVOICE_STATUS_TONE[invoice.status] ?? 'idle'}>
                      {INVOICE_STATUS_LABEL[invoice.status] ?? invoice.status}
                    </Badge>
                  </span>
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {invoice.schoolId?.name ?? ''}
                    {invoice.dueOn ? ` · due ${format(new Date(invoice.dueOn), 'd MMM yyyy')}` : ''}
                    {invoice.purchaseOrderNumber ? ` · PO ${invoice.purchaseOrderNumber}` : ''}
                  </span>
                </span>

                <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                  {formatPaise(invoice.totalPaise, invoice.currency)}
                </span>

                {invoice.status !== 'PAID' && invoice.status !== 'VOID' && (
                  <span className="flex items-center gap-0.5">
                    <ActionIcon
                      intent="approve"
                      icon={CheckCircle2}
                      label={`Mark ${invoice.number} paid`}
                      loading={pay.loading}
                      onClick={() => run(pay.run, invoice.publicId, `${invoice.number} marked paid.`)}
                    />
                    <ActionIcon
                      intent="delete"
                      icon={Ban}
                      label={`Void ${invoice.number}`}
                      onClick={() => setVoiding(invoice)}
                    />
                  </span>
                )}
              </CardBody>
            </Card>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={Boolean(voiding)}
        onClose={() => setVoiding(null)}
        onConfirm={() => run(voidIt.run, voiding.publicId, `${voiding.number} voided.`)}
        loading={voidIt.loading}
        title="Void this invoice?"
        message={
          voiding
            ? `${voiding.number} is withdrawn rather than deleted — the record stays, so "we sent it and withdrew it" is answerable.`
            : ''
        }
        confirmLabel="Void it"
        cancelLabel="Keep it"
      />
    </>
  );
}

export default BillingTab;
