/**
 * Document expiry alerting (`SC-22`, `CO-04`).
 *
 * A fitness certificate that lapsed last Tuesday does not announce itself.
 * The expiry dates have existed on the models since M3 with nothing reading
 * them, which made them a place to type a date rather than a safeguard — this
 * is the thing that reads them.
 *
 * It escalates by proximity rather than alerting once:
 *
 *   30 days  noted, so the office has time to renew it
 *   7 days   said again, more urgently
 *   lapsed   said as a problem, because the vehicle should not be running
 *
 * Each stage fires **once** per document. `expiryNotifiedAt` is stamped with
 * the stage's own threshold rather than with "now", so a nightly sweep does
 * not tell a school about the same certificate thirty times — the failure
 * that makes people turn alerting off.
 *
 * Runs daily. A document's expiry is a date, not a moment; checking it every
 * fifteen seconds would be thirty thousand pointless queries a week.
 */
import { StoredFile } from '../models/StoredFile.js';
import { School } from '../models/School.js';
import { logger } from '../config/logger.js';
import { notify } from '../services/notificationService.js';
import { NOTIFICATION_EVENT } from '../constants/domain.js';

const log = logger.child({ module: 'documentExpiry' });

const DAY_MS = 86_400_000;

/**
 * The stages, furthest out first.
 *
 * `days: 0` is the lapsed case: anything already past its date, however long
 * ago, falls into it.
 */
export const STAGES = Object.freeze([
  { key: 'LAPSED', days: 0, priority: 'HIGH' },
  { key: 'WEEK', days: 7, priority: 'HIGH' },
  { key: 'MONTH', days: 30, priority: 'NORMAL' },
]);

/** Which stage a document is in, or null if it is not due yet. */
export function stageFor(expiresOn, now = new Date()) {
  if (!expiresOn) return null;

  const daysLeft = Math.floor((new Date(expiresOn).getTime() - now.getTime()) / DAY_MS);

  if (daysLeft < 0) return STAGES[0];
  if (daysLeft <= 7) return STAGES[1];
  if (daysLeft <= 30) return STAGES[2];
  return null;
}

/**
 * Has this stage already been reported?
 *
 * The stamp records *which* stage was last reported, by storing the moment the
 * document entered it. A document that has moved from "a month away" to "a
 * week away" has a stamp older than its new stage's boundary, so it is
 * reported again — and only then.
 */
function alreadyReported(file, stage, now) {
  if (!file.expiryNotifiedAt) return false;

  const boundary = new Date(new Date(file.expiresOn).getTime() - stage.days * DAY_MS);
  return file.expiryNotifiedAt >= boundary && file.expiryNotifiedAt <= now;
}

const wording = (file, stage) => {
  const what = file.label || file.documentKind || file.originalName;

  if (stage.key === 'LAPSED') return `${what} has expired.`;
  if (stage.key === 'WEEK') return `${what} expires within a week.`;
  return `${what} expires within a month.`;
};

/**
 * One pass over every school's documents.
 *
 * Scoped per school so the notification fan-out is per tenant — telling one
 * school's office about another's paperwork would be a cross-tenant leak
 * dressed up as a reminder.
 */
export async function sweepExpiringDocuments({ now = new Date() } = {}) {
  const horizon = new Date(now.getTime() + 30 * DAY_MS);

  const due = await StoredFile.find({
    deletedAt: null,
    expiresOn: { $ne: null, $lte: horizon },
  })
    .select('schoolId publicId label documentKind originalName expiresOn expiryNotifiedAt ownerType ownerId')
    .lean();

  if (due.length === 0) return { checked: 0, notified: 0 };

  const schools = new Set(due.map((f) => String(f.schoolId)));
  const active = new Set(
    (await School.find({ _id: { $in: [...schools] } }).select('_id').lean()).map((s) =>
      String(s._id),
    ),
  );

  let notified = 0;

  for (const file of due) {
    if (!active.has(String(file.schoolId))) continue;

    const stage = stageFor(file.expiresOn, now);
    if (!stage || alreadyReported(file, stage, now)) continue;

    notify({
      event: NOTIFICATION_EVENT.DOCUMENT_EXPIRING,
      schoolId: String(file.schoolId),
      notifyStaff: true,
      title: 'A document needs renewing',
      body: wording(file, stage),
      priority: stage.priority,
      fileId: file.publicId,
      ownerType: file.ownerType,
    });

    /*
     * Stamped with the stage's own boundary, not with `now`. Stamping "now"
     * would suppress the next, more urgent stage until the day it expired.
     */
    await StoredFile.updateOne(
      { _id: file._id },
      {
        $set: {
          expiryNotifiedAt: new Date(new Date(file.expiresOn).getTime() - stage.days * DAY_MS),
        },
      },
    );

    notified += 1;
  }

  if (notified) log.info({ checked: due.length, notified }, 'Document expiry sweep');

  return { checked: due.length, notified };
}

export default { sweepExpiringDocuments, stageFor, STAGES };
