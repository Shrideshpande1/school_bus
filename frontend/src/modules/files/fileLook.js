/**
 * How files look, in one place.
 *
 * The office's document screen, the bus drawer and the parent's list all show
 * the same records. A second copy of these tables is a promise that one of
 * them will eventually describe a lapsed certificate as fine.
 */
import {
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  File as FileIcon,
} from 'lucide-react';

const TYPE_ICONS = {
  'application/pdf': FileText,
  'image/jpeg': FileImage,
  'image/png': FileImage,
  'image/webp': FileImage,
  'image/heic': FileImage,
  'text/csv': FileSpreadsheet,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': FileSpreadsheet,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': FileText,
};

export const fileIcon = (mimeType) => TYPE_ICONS[mimeType] ?? FileIcon;

export { FileArchive };

/** Mirrors the server's allowlist, so the file picker offers only what it takes. */
export const ACCEPTED =
  '.pdf,.jpg,.jpeg,.png,.webp,.heic,.csv,.docx,.xlsx,' +
  'application/pdf,image/jpeg,image/png,image/webp,image/heic,text/csv,' +
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document,' +
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const VISIBILITY_LABEL = {
  STAFF: 'School staff only',
  GUARDIANS: "This child's parents",
  ALL_PARENTS: 'Every parent',
  CONTRACTOR: 'The contractor',
};

export const VISIBILITIES = Object.entries(VISIBILITY_LABEL).map(([value, label]) => ({
  value,
  label,
}));

export const OWNER_LABEL = {
  SCHOOL: 'The school',
  BUS: 'Bus',
  DRIVER: 'Driver',
  CARETAKER: 'Caretaker',
  STUDENT: 'Student',
  CONTRACTOR: 'Contractor',
  COMPLAINT: 'Query',
};

/**
 * The document kinds a school actually keeps.
 *
 * Free text underneath, because no list survives contact with a transport
 * department — but offering the common six stops "Insurance", "insurance"
 * and "Ins." becoming three different kinds of document.
 */
export const DOCUMENT_KINDS = [
  { value: 'RC', label: 'Registration certificate' },
  { value: 'INSURANCE', label: 'Insurance' },
  { value: 'PUC', label: 'Pollution certificate' },
  { value: 'FITNESS', label: 'Fitness certificate' },
  { value: 'PERMIT', label: 'Permit' },
  { value: 'TAX', label: 'Road tax' },
  { value: 'LICENCE', label: 'Driving licence' },
  { value: 'POLICE_VERIFICATION', label: 'Police verification' },
  { value: 'MEDICAL', label: 'Medical certificate' },
  { value: 'OTHER', label: 'Other' },
];

/** `1.4 MB`. Bytes are not a unit anybody reads. */
export function readableSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const DAY_MS = 86_400_000;

/**
 * How a document's expiry should read.
 *
 * The same three stages the server's sweep uses, so the screen and the
 * notification never disagree about whether something is urgent.
 */
export function expiryState(expiresOn) {
  if (!expiresOn) return null;

  const days = Math.floor((new Date(expiresOn).getTime() - Date.now()) / DAY_MS);

  if (days < 0) return { tone: 'danger', label: 'Expired', days };
  if (days <= 7) return { tone: 'danger', label: `${days === 0 ? 'Expires today' : `${days} days left`}`, days };
  if (days <= 30) return { tone: 'warn', label: `${days} days left`, days };
  return { tone: 'ok', label: 'Valid', days };
}
