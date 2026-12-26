/**
 * AnnouncementReceipt — one recipient's copy of one announcement.
 *
 * A row per recipient, not a list on the announcement, for the same reason
 * `notifications` is a row per recipient: "has this parent acknowledged it"
 * has nowhere else to live, and an array of 300 subdocuments that every
 * acknowledgement rewrites is a document-level write conflict waiting to
 * happen on the morning everyone reads it at once.
 *
 * Separate from the notification it arrives as, which is the part worth being
 * clear about. A notification is a convenience copy and is swept after ninety
 * days; this is the record that someone was told, and it is not swept. An
 * office asked in March who confirmed the February trip consent needs an
 * answer, and the inbox entry will be long gone.
 */
import mongoose from 'mongoose';

const { Schema } = mongoose;

const announcementReceiptSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    announcementId: { type: Schema.Types.ObjectId, ref: 'Announcement', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    /**
     * Why this person is on the list.
     *
     * "Parent of a child in class 5" rather than nothing, so the office can
     * answer a parent asking why they received something — and so a bug in
     * audience resolution is visible in the data rather than only in the
     * count.
     */
    reason: { type: String, maxlength: 120 },

    readAt: { type: Date, default: null },
    acknowledgedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'announcementReceipts' },
);

/** One receipt per person per announcement, enforced rather than assumed. */
announcementReceiptSchema.index({ announcementId: 1, userId: 1 }, { unique: true });

/** A recipient's own list, newest first. */
announcementReceiptSchema.index({ userId: 1, createdAt: -1 });

/** The office's "who has not acknowledged yet" read. Partial: the open ones. */
announcementReceiptSchema.index(
  { announcementId: 1, acknowledgedAt: 1 },
  { partialFilterExpression: { acknowledgedAt: null } },
);

export const AnnouncementReceipt = mongoose.model(
  'AnnouncementReceipt',
  announcementReceiptSchema,
);
export default AnnouncementReceipt;
