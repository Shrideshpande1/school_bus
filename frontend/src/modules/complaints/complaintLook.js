/**
 * How a query or complaint looks, in one place.
 *
 * The parent's screen, the office's inbox and the teacher's list render the
 * same records. A second copy of these tables is a promise that one of them
 * will eventually call a safety complaint something different from the one
 * the office is reading.
 */
import {
  AlertTriangle,
  Banknote,
  Bus,
  Clock,
  MapPinOff,
  MessageSquare,
  ShieldAlert,
  UserX,
} from 'lucide-react';

export const KIND_LABEL = {
  QUERY: 'Query',
  COMPLAINT: 'Complaint',
};

export const KINDS = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }));

const CATEGORY_ICONS = {
  CHILD_SAFETY: ShieldAlert,
  DRIVING: AlertTriangle,
  DELAY: Clock,
  MISSED_STOP: MapPinOff,
  STAFF_CONDUCT: UserX,
  VEHICLE_CONDITION: Bus,
  BILLING: Banknote,
  OTHER: MessageSquare,
};

export const categoryIcon = (category) => CATEGORY_ICONS[category] ?? MessageSquare;

export const CATEGORY_LABEL = {
  CHILD_SAFETY: "My child's safety",
  DRIVING: 'How the bus was driven',
  DELAY: 'The bus was late',
  MISSED_STOP: 'The bus missed our stop',
  STAFF_CONDUCT: 'Staff conduct',
  VEHICLE_CONDITION: 'The condition of the bus',
  BILLING: 'Fees and billing',
  OTHER: 'Something else',
};

export const CATEGORIES = Object.entries(CATEGORY_LABEL).map(([value, label]) => ({
  value,
  label,
}));

/** Mirrors `COMPLAINT_SAFETY_CATEGORIES` on the server. */
export const SAFETY_CATEGORIES = ['CHILD_SAFETY', 'DRIVING'];

export const RECIPIENT_LABEL = {
  OFFICE: 'The school office',
  TEACHER: "My child's class teacher",
  CARETAKER: 'The bus caretaker',
  DRIVER: 'The bus driver',
};

export const RECIPIENTS = Object.entries(RECIPIENT_LABEL).map(([value, label]) => ({
  value,
  label,
}));

export const STATUS_LABEL = {
  OPEN: 'Open',
  ACKNOWLEDGED: 'Acknowledged',
  INVESTIGATING: 'Looking into it',
  RESOLVED: 'Answered',
  CLOSED: 'Closed',
};

export const STATUS_TONE = {
  OPEN: 'warn',
  ACKNOWLEDGED: 'info',
  INVESTIGATING: 'info',
  RESOLVED: 'ok',
  CLOSED: 'idle',
};

export const STATUSES = Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }));

/**
 * What the office may move it to next.
 *
 * The same table as `COMPLAINT_TRANSITIONS` on the server. Duplicated on
 * purpose rather than fetched: the server refuses an illegal move regardless,
 * and a dropdown that offers one only to have it rejected is worse than a
 * dropdown that does not offer it.
 */
export const NEXT_STATUSES = {
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'RESOLVED'],
  INVESTIGATING: ['RESOLVED'],
  RESOLVED: ['CLOSED', 'INVESTIGATING'],
  CLOSED: [],
};

export const isSafetyCategory = (category) => SAFETY_CATEGORIES.includes(category);

export const isOpen = (status) => status !== 'RESOLVED' && status !== 'CLOSED';

/** Open, and past the date the school gave itself to answer. */
export const isOverdue = (complaint) =>
  Boolean(complaint?.dueAt) && isOpen(complaint.status) && new Date(complaint.dueAt) < new Date();
