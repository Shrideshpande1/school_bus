/**
 * Notification — one message for one person.
 *
 * A row per recipient, not per event. A boarding on a bus carrying thirty
 * children produces thirty notifications, each addressable, each independently
 * readable and dismissible. Storing one event and fanning out at read time
 * would mean "has this parent seen it" has nowhere to live.
 *
 * The message text is rendered when the notification is created, not when it is
 * read. A parent opening the app a week later should see what was true at the
 * time — "Aarav boarded BUS-001 at 07:42" — not a sentence rebuilt from data
 * that has since changed.
 */
import mongoose from 'mongoose';
import {
  NOTIFICATION_EVENT,
  NOTIFICATION_CATEGORY,
  NOTIFICATION_PRIORITY,
  NOTIFICATION_CHANNEL,
} from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/** Per-channel delivery outcome. In-app is immediate; the rest are attempted. */
const deliverySchema = new Schema(
  {
    channel: { type: String, enum: Object.values(NOTIFICATION_CHANNEL), required: true },
    status: {
      type: String,
      enum: ['PENDING', 'SENT', 'FAILED', 'SKIPPED'],
      default: 'PENDING',
    },
    attemptedAt: Date,
    error: { type: String, maxlength: 300 },
  },
  { _id: false },
);

const notificationSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.NOTIFICATION),
    },

    /** Who this one is for. */
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    event: { type: String, enum: Object.values(NOTIFICATION_EVENT), required: true, index: true },
    category: {
      type: String,
      enum: Object.values(NOTIFICATION_CATEGORY),
      default: NOTIFICATION_CATEGORY.TRANSPORT,
      index: true,
    },
    priority: {
      type: String,
      enum: Object.values(NOTIFICATION_PRIORITY),
      default: NOTIFICATION_PRIORITY.NORMAL,
    },

    /** Rendered at creation. See the note above. */
    title: { type: String, required: true, maxlength: 160 },
    body: { type: String, required: true, maxlength: 500 },

    /**
     * What it refers to, so the UI can link through. Public ids rather than
     * ObjectIds, because this is read by a client (ADR-017).
     */
    subject: {
      studentId: { type: Schema.Types.ObjectId, ref: 'Student', default: null },
      studentName: { type: String, maxlength: 160 },
      tripId: { type: Schema.Types.ObjectId, ref: 'Trip', default: null },
      busId: { type: Schema.Types.ObjectId, ref: 'Bus', default: null },
      busFleetNumber: { type: String, maxlength: 20 },
      stopName: { type: String, maxlength: 120 },
      /**
       * The announcement this notification is the nudge for, if it is one.
       * The public id as well as the reference, because the client opens it
       * by public id and should not need a second round trip to learn it.
       */
      announcementId: { type: Schema.Types.ObjectId, ref: 'Announcement', default: null },
      announcementPublicId: { type: String, maxlength: 24 },
    },

    /**
     * When the thing happened, which is not always when this was created.
     *
     * Deliberately not `index: true`: the TTL index below covers this key, and
     * declaring it twice with different options makes Mongo refuse both.
     */
    occurredAt: { type: Date, required: true, default: () => new Date() },

    readAt: { type: Date, default: null },

    deliveries: { type: [deliverySchema], default: [] },
  },
  { timestamps: true, collection: 'notifications' },
);

/* Indexes ------------------------------------------------------------------ */

/** The inbox query: this person's notifications, newest first. */
notificationSchema.index({ userId: 1, occurredAt: -1 });
/** The unread badge. Partial, because most rows are read and need no entry. */
notificationSchema.index(
  { userId: 1, readAt: 1 },
  { partialFilterExpression: { readAt: null } },
);
notificationSchema.index({ schoolId: 1, event: 1, occurredAt: -1 });

/**
 * Notifications expire after 90 days.
 *
 * They are a convenience copy, not a record. What actually happened lives in
 * `attendanceEvents` and `auditLogs`, which are never swept — so expiring these
 * loses nothing and keeps a parent's inbox from growing without bound.
 */
notificationSchema.index({ occurredAt: 1 }, { expireAfterSeconds: 90 * 86_400 });

notificationSchema.virtual('isRead').get(function isRead() {
  return this.readAt !== null;
});

export const Notification = mongoose.model('Notification', notificationSchema);
export default Notification;
