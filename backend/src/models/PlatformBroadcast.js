/**
 * One thing the platform has to tell several schools (`SA-13`, `SA-23`).
 *
 * "Maintenance on Sunday between 02:00 and 04:00." Until now the only way to
 * say that was to act inside each school in turn and write the same
 * announcement by hand, once per tenant.
 *
 * ## Why this is not an announcement with a nullable `schoolId`
 *
 * That was the obvious shape and it is the wrong one. `CLAUDE.md`'s first
 * non-negotiable rule is that every school-owned resource is tenant-scoped by
 * `schoolId`, and the moment one document in `announcements` has none, every
 * query over that collection needs a second rule for the exception — the
 * office's list, the receipt join, the archive sweep, the tenant guard in the
 * repository. One of those would eventually be written without it, and the
 * failure would be an announcement from one school appearing in another's
 * centre.
 *
 * So a broadcast is a **separate record on the platform plane** that fans out
 * into one ordinary, fully tenant-scoped `Announcement` per school. Each
 * school's copy behaves exactly like one its own office wrote: it resolves
 * its own audience, writes its own receipts, and is acknowledged by its own
 * people. Nothing downstream of it learns a new case.
 *
 * ## What is kept here
 *
 * The wording once, who it was sent to, and what happened to each school —
 * because "we told everybody" is a claim somebody will have to check, and a
 * per-school outcome is the only honest answer to it. The `deliveries` array
 * is the receipt: it names the school, the announcement written in it, and
 * how many people that reached, or why it did not.
 */
import mongoose from 'mongoose';

import {
  ANNOUNCEMENT_AUDIENCE,
  ANNOUNCEMENT_KIND,
  BROADCAST_STATUS,
  NOTIFICATION_PRIORITY,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/**
 * What happened in one school.
 *
 * A failure is recorded rather than thrown, because one school with no
 * matching recipients must not stop the other forty from being told.
 */
const deliverySchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true },
    schoolName: { type: String, maxlength: 200 },

    /** The tenant-scoped announcement this became. Null if it never got that far. */
    announcementId: { type: Schema.Types.ObjectId, ref: 'Announcement', default: null },
    announcementPublicId: { type: String, maxlength: 40, default: null },

    recipientCount: { type: Number, default: 0 },

    /** Absent on success. Carries the reason, for the operator to read. */
    failureReason: { type: String, maxlength: 400, default: null },

    deliveredAt: { type: Date, default: null },
  },
  { _id: false },
);

const platformBroadcastSchema = new Schema(
  {
    /*
     * No `schoolId` — and that is the point of the file. This record belongs
     * to the platform, not to a tenant, which is why it lives in its own
     * collection rather than as a special case in `announcements`.
     */
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.BROADCAST),
    },

    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },

    kind: {
      type: String,
      enum: Object.values(ANNOUNCEMENT_KIND),
      default: ANNOUNCEMENT_KIND.GENERAL,
    },
    priority: {
      type: String,
      enum: Object.values(NOTIFICATION_PRIORITY),
      default: NOTIFICATION_PRIORITY.NORMAL,
    },

    /**
     * Who inside each school hears it.
     *
     * Only the broad role groups, never `CLASSES` or `BUSES`: those name ids
     * that exist in one school and mean nothing in the next, so a broadcast
     * addressed to "class 5" would be addressed to a different class in every
     * tenant, or to none. `SA-23` — a direct word to a school's
     * administrators — is this set to `STAFF` with one school selected.
     */
    audience: {
      type: [{ type: String, enum: [ANNOUNCEMENT_AUDIENCE.EVERYONE, ANNOUNCEMENT_AUDIENCE.PARENTS, ANNOUNCEMENT_AUDIENCE.TEACHERS, ANNOUNCEMENT_AUDIENCE.CREW, ANNOUNCEMENT_AUDIENCE.STAFF] }],
      default: [ANNOUNCEMENT_AUDIENCE.STAFF],
    },

    requiresAcknowledgement: { type: Boolean, default: false },
    acknowledgeBy: { type: Date, default: null },

    /**
     * The schools it is addressed to, frozen at send.
     *
     * Resolved from the filter when it is sent and then stored, so a school
     * created next week is not retrospectively part of a broadcast that went
     * out before it existed.
     */
    schoolIds: { type: [{ type: Schema.Types.ObjectId, ref: 'School' }], default: [] },

    /** `ALL` means every active school at the moment of sending. */
    targetAll: { type: Boolean, default: false },

    status: {
      type: String,
      enum: Object.values(BROADCAST_STATUS),
      default: BROADCAST_STATUS.DRAFT,
      index: true,
    },

    deliveries: { type: [deliverySchema], default: [] },

    /** Totals, so a list screen does not have to sum an array per row. */
    schoolsReached: { type: Number, default: 0 },
    schoolsFailed: { type: Number, default: 0 },
    recipientCount: { type: Number, default: 0 },

    sentAt: { type: Date, default: null },
    sentBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, maxlength: 160 },
  },
  { timestamps: true, collection: 'platformBroadcasts' },
);

/** The operator's list: newest first. */
platformBroadcastSchema.index({ createdAt: -1 });
platformBroadcastSchema.index({ status: 1, sentAt: -1 });

export const PlatformBroadcast = mongoose.model('PlatformBroadcast', platformBroadcastSchema);
export default PlatformBroadcast;
