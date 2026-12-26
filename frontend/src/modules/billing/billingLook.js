/**
 * How money and plans look, in one place.
 *
 * The platform's ledger and a school's own billing page render the same
 * figures. A second copy of the formatter is a second chance to show a
 * school a number that disagrees with its invoice.
 */

/**
 * `₹1,50,000.00`.
 *
 * Takes **paise**, because that is what the API sends and what the server
 * stores. Converting to rupees anywhere other than here is how a total ends
 * up a paisa out from the sum of its lines.
 */
export function formatPaise(paise, currency = 'INR') {
  if (paise == null || Number.isNaN(Number(paise))) return '—';

  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(Number(paise) / 100);
}

/** Rupees in, paise out. For a form field, which is the only place rupees exist. */
export const toPaise = (rupees) => Math.round(Number(rupees || 0) * 100);
export const toRupees = (paise) => Number(paise || 0) / 100;

export const TERM_LABEL = {
  ONE_YEAR: 'One year',
  TWO_YEARS: 'Two years',
  THREE_YEARS: 'Three years',
};

export const TERMS = Object.entries(TERM_LABEL).map(([value, label]) => ({ value, label }));

export const SUBSCRIPTION_STATUS_TONE = {
  TRIAL: 'info',
  PENDING: 'idle',
  ACTIVE: 'ok',
  EXPIRED: 'danger',
  CANCELLED: 'idle',
};

export const SUBSCRIPTION_STATUS_LABEL = {
  TRIAL: 'Trial',
  PENDING: 'Starts later',
  ACTIVE: 'Active',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};

export const INVOICE_STATUS_TONE = {
  DRAFT: 'idle',
  ISSUED: 'warn',
  PAID: 'ok',
  OVERDUE: 'danger',
  VOID: 'idle',
};

export const INVOICE_STATUS_LABEL = {
  DRAFT: 'Draft',
  ISSUED: 'Awaiting payment',
  PAID: 'Paid',
  OVERDUE: 'Overdue',
  VOID: 'Void',
};

export const PAYMENT_METHODS = [
  { value: 'BANK_TRANSFER', label: 'Bank transfer' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'CASH', label: 'Cash' },
  { value: 'ONLINE', label: 'Online' },
  { value: 'OTHER', label: 'Other' },
];

export const EXPIRY_ACTIONS = [
  { value: 'GRACE', label: 'Keep running, chase payment' },
  { value: 'SUSPEND', label: 'Make the school read-only' },
];

export const FEATURE_LABEL = {
  liveTracking: 'Live tracking',
  routeDeviation: 'Route deviation alerts',
  emergencyAlerts: 'Emergency alerts',
  contractorPortal: 'Contractor portal',
  advancedReports: 'Advanced reports',
  whatsappNotifications: 'WhatsApp notifications',
};

export const FEATURE_KEYS = Object.keys(FEATURE_LABEL);

/**
 * How a seat count should read.
 *
 * `null` is unlimited, which is a different statement from a limit of zero
 * and has to stay distinguishable all the way to the screen.
 */
export function seatState(line) {
  if (!line || line.limit == null) return { tone: 'idle', label: 'Unlimited' };
  if (line.used > line.limit) return { tone: 'danger', label: 'Over the limit' };
  if (line.atLimit) return { tone: 'danger', label: 'At the limit' };
  if (line.remaining <= Math.max(1, line.limit * 0.1)) return { tone: 'warn', label: 'Nearly full' };
  return { tone: 'ok', label: `${line.remaining} left` };
}

/** Days until a date, or null. */
export function daysUntil(date) {
  if (!date) return null;
  return Math.ceil((new Date(date).getTime() - Date.now()) / 86_400_000);
}

/* The sale (`SA-24`, `SA-25`) ---------------------------------------------- */

export const REQUEST_STATUS_LABEL = {
  SUBMITTED: 'Waiting for a quotation',
  QUOTED: 'Quoted — awaiting your acceptance',
  ACCEPTED: 'Accepted — awaiting the invoice',
  INVOICED: 'Invoiced — awaiting payment',
  ACTIVATED: 'Active',
  REJECTED: 'Not accepted',
  WITHDRAWN: 'Withdrawn',
};

export const REQUEST_STATUS_TONE = {
  SUBMITTED: 'warn',
  QUOTED: 'info',
  ACCEPTED: 'info',
  INVOICED: 'warn',
  ACTIVATED: 'ok',
  REJECTED: 'danger',
  WITHDRAWN: 'idle',
};

/** What the platform calls each step, which is shorter — it is a queue. */
export const REQUEST_STATUS_SHORT = {
  SUBMITTED: 'New',
  QUOTED: 'Quoted',
  ACCEPTED: 'Accepted',
  INVOICED: 'Invoiced',
  ACTIVATED: 'Active',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

export const PAYMENT_STATUS_LABEL = {
  DECLARED: 'Awaiting confirmation',
  CONFIRMED: 'Confirmed',
  REJECTED: 'Not matched',
};

export const PAYMENT_STATUS_TONE = {
  DECLARED: 'warn',
  CONFIRMED: 'ok',
  REJECTED: 'danger',
};

export const REQUEST_KIND_LABEL = {
  TRIAL: 'Trial',
  NEW: 'New',
  RENEWAL: 'Renewal',
  CHANGE: 'Change of package',
};

/**
 * What to tell a school whose writes are being refused (`SA-26`).
 *
 * The reason codes come from `accessService`, and each needs a different
 * sentence: "renew" and "your term has not started yet" are not the same
 * problem and a single generic message would send half of them to the wrong
 * place.
 */
export const ACCESS_MESSAGE = {
  LAPSED: {
    title: 'Your subscription has ended',
    body: 'You can read everything and a trip already running is unaffected, but nothing new can be added until you renew. Choose a package below.',
  },
  CANCELLED: {
    title: 'Your subscription was cancelled',
    body: 'Reading, safety and a trip already running are unaffected. Choose a package below to start again.',
  },
  NOT_STARTED: {
    title: 'Your term has not started yet',
    body: 'Everything is ready and waiting for the start date on your subscription.',
  },
  SUSPENDED: {
    title: 'This school account is suspended',
    body: 'Contact your account manager. Nothing has been deleted.',
  },
  IN_GRACE: {
    title: 'Your subscription has ended, and you are inside the grace period',
    body: 'Everything still works. Renew before the grace period ends to avoid interruption.',
  },
  ENDING_SOON: {
    title: 'Your subscription ends soon',
    body: 'Renew below to carry on without interruption. Nothing is deleted when a term ends.',
  },
};
