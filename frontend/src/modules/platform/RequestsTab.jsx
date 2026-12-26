import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format, formatDistanceToNow } from 'date-fns';
import { Ban, FileText, PlayCircle, Receipt } from 'lucide-react';

import { platformBilling as api } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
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
  Select,
  Textarea,
} from '../../components/ui/index.js';
import {
  formatPaise,
  REQUEST_KIND_LABEL,
  REQUEST_STATUS_SHORT,
  REQUEST_STATUS_TONE,
  TERM_LABEL,
} from '../billing/billingLook.js';

/**
 * The queue of schools asking to buy something (`SA-24`).
 *
 * This is the screen the sale is actually worked from, and it is a queue
 * rather than a list: oldest first, open ones first, with the next action on
 * each row. Three buttons across the whole tab — quote it, invoice it,
 * reject it — because there are only three things a person does here and a
 * fourth would mean the flow had grown a branch nobody designed.
 *
 * Note what is **not** on this screen: confirming money. That is a different
 * permission (`payment.confirm`) and a different tab, and keeping the two
 * apart is what stops "I quoted them, so I may as well mark it paid" from
 * being one click.
 */
export function RequestsTab() {
  const dispatch = useDispatch();
  const [showAll, setShowAll] = useState(false);
  const [quoting, setQuoting] = useState(null);
  const [rejecting, setRejecting] = useState(null);

  const fetcher = useCallback(
    () => api.requests(showAll ? { limit: 200 } : { open: true, limit: 200 }),
    [showAll],
  );
  const { data, loading, error, reload } = useRecord(fetcher, `requests-${showAll}`);

  const invoiceIt = useMutation((id) => api.invoiceRequest(id));
  const activate = useMutation((id) => api.activateRequest(id));
  const reject = useMutation(({ id, reason }) => api.rejectRequest(id, reason));

  const run = async (mutation, args, message) => {
    const result = await mutation(args);
    dispatch(
      addToast(
        result.ok
          ? { message, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) {
      setRejecting(null);
      reload();
    }
  };

  if (loading && !data) return <LoadingState label="Loading requests…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {items.length === 0
            ? 'Nothing waiting.'
            : `${items.length} request${items.length === 1 ? '' : 's'}${showAll ? '' : ' open'}.`}
        </p>

        <Button size="sm" variant="secondary" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show only open' : 'Show everything'}
        </Button>
      </div>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileText}
            title="No open requests"
            description="A school asking for a package from its own Billing page appears here."
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((request) => (
            <li key={request.publicId}>
              <Card>
                <CardBody className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                        {request.schoolId?.name ?? 'A school'}
                      </span>
                      <span className="block text-xs text-gray-500 dark:text-gray-400">
                        <span className="font-mono">{request.number}</span> ·{' '}
                        {REQUEST_KIND_LABEL[request.kind] ?? request.kind} ·{' '}
                        {request.quoted?.packageName ?? request.packageId?.name ?? '—'} ·{' '}
                        {TERM_LABEL[request.term] ?? request.term}
                      </span>
                    </span>

                    <Badge tone={REQUEST_STATUS_TONE[request.status] ?? 'idle'}>
                      {REQUEST_STATUS_SHORT[request.status] ?? request.status}
                    </Badge>

                    {request.quoted && (
                      <span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                        {formatPaise(request.quoted.netPaise, request.quoted.currency)}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Asked{' '}
                    {request.createdAt
                      ? formatDistanceToNow(new Date(request.createdAt), { addSuffix: true })
                      : ''}
                    {request.preferredStartOn
                      ? ` · wants to start ${format(new Date(request.preferredStartOn), 'd MMM yyyy')}`
                      : ''}
                  </p>

                  {request.notes && (
                    <p className="rounded bg-gray-50 px-2 py-1.5 text-xs text-gray-700 dark:bg-gray-700/40 dark:text-gray-200">
                      {request.notes}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {request.status === 'SUBMITTED' && (
                      <Button size="sm" icon={FileText} onClick={() => setQuoting(request)}>
                        Quote it
                      </Button>
                    )}

                    {request.status === 'ACCEPTED' && (
                      <Button
                        size="sm"
                        icon={Receipt}
                        loading={invoiceIt.loading}
                        onClick={() =>
                          run(
                            invoiceIt.run,
                            request.publicId,
                            `Invoice raised for ${request.number}.`,
                          )
                        }
                      >
                        Raise the invoice
                      </Button>
                    )}

                    {request.status === 'QUOTED' && (
                      <span className="self-center text-xs text-gray-500 dark:text-gray-400">
                        Waiting for the school to accept the quotation.
                      </span>
                    )}

                    {request.status === 'INVOICED' && (
                      <>
                        <span className="self-center text-xs text-gray-500 dark:text-gray-400">
                          Waiting for payment. Confirm it on the Payments tab.
                        </span>
                        {/*
                          The repair for a confirmed payment whose term did
                          not start — see the note in `saleService`. It
                          refuses unless the invoice really is settled, so it
                          is safe to leave on the row.
                        */}
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={PlayCircle}
                          loading={activate.loading}
                          onClick={() =>
                            run(
                              activate.run,
                              request.publicId,
                              `${request.number} activated.`,
                            )
                          }
                        >
                          Activate a paid one
                        </Button>
                      </>
                    )}

                    {['SUBMITTED', 'QUOTED', 'ACCEPTED', 'INVOICED'].includes(request.status) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Ban}
                        onClick={() => setRejecting(request)}
                      >
                        Reject
                      </Button>
                    )}
                  </div>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {quoting && (
        <QuoteDrawer
          request={quoting}
          onClose={() => setQuoting(null)}
          onDone={() => {
            setQuoting(null);
            reload();
          }}
        />
      )}

      {rejecting && (
        <RejectDrawer
          request={rejecting}
          loading={reject.loading}
          onClose={() => setRejecting(null)}
          onConfirm={(reason) =>
            run(reject.run, { id: rejecting.publicId, reason }, `${rejecting.number} rejected.`)
          }
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Answer a request with a price.
 *
 * There is no amount on this form, which is the point. The package and term
 * were chosen by the school and are re-priced from the catalogue by the
 * server; all an operator decides is the tax rate, how long the offer
 * stands, and what to say. An operator who could type a number here would be
 * a second source of truth for what a package costs.
 */
function QuoteDrawer({ request, onClose, onDone }) {
  const dispatch = useDispatch();

  const [taxRatePercent, setTaxRatePercent] = useState('18');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');

  const quote = useMutation((body) => api.quoteRequest(request.publicId, body));

  const submit = async () => {
    const result = await quote.run({
      taxRatePercent: Number(taxRatePercent) || 0,
      validUntil: validUntil || undefined,
      notes: notes || undefined,
    });

    dispatch(
      addToast(
        result.ok
          ? {
              message: `${result.data.quotation.number} sent to ${request.schoolId?.name ?? 'the school'}.`,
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
      title={`Quote ${request.number}`}
      description={`${request.schoolId?.name ?? 'A school'} · ${request.packageId?.name ?? ''} · ${
        TERM_LABEL[request.term] ?? request.term
      }`}
    >
      <div className="space-y-4">
        <Alert variant="info">
          The price comes from the catalogue, not from this form, and it is frozen onto the request
          the moment you send it. Editing the package afterwards will not restate this quotation.
        </Alert>

        {request.notes && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              What they said
            </p>
            <p className="rounded bg-gray-50 px-2 py-1.5 text-sm text-gray-700 dark:bg-gray-700/40 dark:text-gray-200">
              {request.notes}
            </p>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Tax rate (%)"
            type="number"
            inputMode="decimal"
            value={taxRatePercent}
            onChange={(e) => setTaxRatePercent(e.target.value)}
            hint="Defaults to the platform setting if left empty."
          />
          <Input
            label="Valid until"
            type="date"
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            hint="An offer that never lapses is a price list."
          />
        </div>

        <Textarea
          label="Notes on the quotation"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Anything their finance office needs"
        />

        <Button icon={FileText} onClick={submit} loading={quote.loading}>
          Send the quotation
        </Button>
      </div>
    </Drawer>
  );
}

function RejectDrawer({ request, loading, onClose, onConfirm }) {
  const [reason, setReason] = useState('');

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Reject ${request.number}`}
      description="The school is told the reason, so write one they can act on."
    >
      <div className="space-y-4">
        <Textarea
          label="Reason"
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="We cannot offer this package on a one-year term; ask for the three-year one."
        />

        <Button
          variant="danger"
          icon={Ban}
          disabled={!reason.trim()}
          loading={loading}
          onClick={() => onConfirm(reason.trim())}
        >
          Reject it
        </Button>
      </div>
    </Drawer>
  );
}

export default RequestsTab;
