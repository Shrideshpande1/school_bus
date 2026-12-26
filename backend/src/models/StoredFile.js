/**
 * StoredFile — one uploaded file, and who may read it (`PL-27`).
 *
 * The bytes live behind `services/storage`; this is the record that says what
 * they are, who put them there, and who is allowed to ask for them back.
 * Nothing serves a file by path: a read goes through this record first, which
 * is what makes "child-related documents must not be world-readable by URL"
 * true rather than aspirational.
 *
 * **Attachment, not ownership.** A file is attached to something — a bus, a
 * driver, a student, a school — by `ownerType` and `ownerId`. That pair is
 * what the permission check reads, so adding a seventh kind of attachment
 * later is a case in one switch rather than a new collection.
 *
 * **Scanning is a state, not an event.** `scanStatus` starts PENDING and a
 * file that is not CLEAN is not served when `UPLOAD_REQUIRE_SCAN` is on. The
 * hook exists with no scanner behind it in development, so wiring one in is
 * configuration rather than a schema change.
 */
import mongoose from 'mongoose';
import { FILE_OWNER_TYPE, FILE_SCAN_STATUS, FILE_VISIBILITY } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const storedFileSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.FILE),
    },

    /**
     * The storage key. Opaque, random, tenant-prefixed, and never derived
     * from the uploaded filename — see `services/storage`.
     */
    key: { type: String, required: true, unique: true, maxlength: 300 },

    /** What the uploader called it. Shown to people; never used as a path. */
    originalName: { type: String, required: true, trim: true, maxlength: 255 },

    mimeType: { type: String, required: true, maxlength: 160 },
    size: { type: Number, required: true, min: 0 },
    /** sha256, so a re-upload of the same bytes is recognisable. */
    checksum: { type: String, maxlength: 64 },

    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    uploadedByName: { type: String, maxlength: 160 },

    /* What it is attached to ----------------------------------------------- */

    ownerType: {
      type: String,
      enum: Object.values(FILE_OWNER_TYPE),
      required: true,
      index: true,
    },
    /** Null for a file attached to the school itself rather than a record. */
    ownerId: { type: Schema.Types.ObjectId, default: null, index: true },

    /**
     * Who may read it.
     *
     * `STAFF` is the safe default: a file nobody deliberately shared is not
     * shared. `GUARDIANS` is the one that matters — it means the parents of
     * the student named in `ownerId`, and nobody else's parents.
     */
    visibility: {
      type: String,
      enum: Object.values(FILE_VISIBILITY),
      default: FILE_VISIBILITY.STAFF,
      required: true,
      index: true,
    },

    /** A human label: "Insurance", "Fitness certificate", "Term 2 invoice". */
    label: { type: String, trim: true, maxlength: 160 },
    note: { type: String, maxlength: 1000 },

    /**
     * Document expiry (`SC-22`, `CO-04`).
     *
     * On the file rather than only on the record it belongs to, because the
     * thing that expires is the certificate, and the certificate is the file.
     * Indexed so the alerting sweep is a range scan rather than a collection
     * scan.
     */
    documentKind: { type: String, trim: true, maxlength: 60 },
    issuedOn: Date,
    expiresOn: { type: Date, index: true },

    /** Set by the expiry job so one document warns once, not every night. */
    expiryNotifiedAt: Date,

    /* Scanning -------------------------------------------------------------- */

    scanStatus: {
      type: String,
      enum: Object.values(FILE_SCAN_STATUS),
      default: FILE_SCAN_STATUS.PENDING,
      required: true,
      index: true,
    },
    scannedAt: Date,
    scanResult: { type: String, maxlength: 300 },

    /* Removal --------------------------------------------------------------- */

    /**
     * Soft deletion. The bytes go; the row stays, so "who deleted the
     * insurance certificate, and when" has an answer.
     */
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'storedFiles' },
);

/* Indexes ------------------------------------------------------------------ */

/** Everything attached to one record, newest first. */
storedFileSchema.index({ schoolId: 1, ownerType: 1, ownerId: 1, deletedAt: 1, createdAt: -1 });
/** A family's shared files. */
storedFileSchema.index({ schoolId: 1, visibility: 1, deletedAt: 1, createdAt: -1 });
/** The expiry sweep. */
storedFileSchema.index({ schoolId: 1, expiresOn: 1, deletedAt: 1 });

storedFileSchema.virtual('isExpired').get(function isExpired() {
  return Boolean(this.expiresOn) && this.expiresOn < new Date();
});

export const StoredFile = mongoose.model('StoredFile', storedFileSchema);
export default StoredFile;
