/**
 * A question somebody asked the assistant, and what it did about it (`M23`).
 *
 * Kept for three reasons, in order of how much they matter.
 *
 * **Audit.** `CLAUDE.md` requires important actions to be recorded. A question
 * is a read, and reads are not normally audited here — but this one is a read
 * performed by a model on a user's behalf, and "what did the assistant tell
 * the office about that child" has to have an answer. The tool and arguments
 * are recorded, so the row says what was actually looked up rather than what
 * was typed.
 *
 * **Knowing what to build.** `intent` is the resolver shape that matched, or
 * null when the model had to be spent. A month of nulls is a list of the
 * question shapes worth teaching the resolver, which is the only way the
 * zero-cost path grows.
 *
 * **Cost.** `modelCalls` and the token counts make "is this affordable" a
 * query rather than a guess.
 *
 * The question text is stored. The *answer* text is not: it is derivable from
 * the tool and its result, it is the longest field, and storing a generated
 * sentence about a child invites it being read later as though it were a
 * record. The tool call is the fact; the sentence was a rendering of it.
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const assistantThreadSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.ASK),
    },

    askedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    askedByRole: { type: String, maxlength: 40 },

    /** As typed, scrubbed and capped. Never the answer. */
    question: { type: String, required: true, maxlength: 500 },

    /** The resolver shape that matched, or null when the model was needed. */
    intent: { type: String, maxlength: 60, default: null, index: true },

    /** Which layer answered. The number that decides whether this is affordable. */
    path: {
      type: String,
      enum: ['RESOLVER', 'PLANNER', 'NONE'],
      required: true,
      index: true,
    },

    tool: { type: String, maxlength: 60, default: null },

    /**
     * The arguments the tool ran with.
     *
     * `Mixed`, because every tool takes a different shape and a schema here
     * would have to be edited every time one is added. Written only by the
     * service, never from a request body.
     */
    toolArgs: { type: Schema.Types.Mixed, default: null },

    /** Model calls this question cost. 0 is the goal and the common case. */
    modelCalls: { type: Number, default: 0, min: 0 },
    tokensIn: { type: Number, default: 0, min: 0 },
    tokensOut: { type: Number, default: 0, min: 0 },

    /** Whether the answer came back without the model it would normally use. */
    degraded: { type: String, maxlength: 40, default: null },

    latencyMs: { type: Number, default: 0, min: 0 },

    /** Set when the question could not be answered, for triage. */
    failure: { type: String, maxlength: 120, default: null },

    correlationId: { type: String, maxlength: 64 },
  },
  { timestamps: true, versionKey: false },
);

/** "What did this person ask, most recent first" — the history pane's query. */
assistantThreadSchema.index({ schoolId: 1, askedByUserId: 1, createdAt: -1 });

/**
 * Expire on their own.
 *
 * A TTL index rather than a sweeper job: this collection has no retention
 * obligation — it is not a safety record and `CLAUDE.md`'s retention rule does
 * not reach it — so the right behaviour is for it to not accumulate. Mongo
 * reads `expireAfterSeconds` once at index creation; changing the retention
 * window needs the index dropped and rebuilt.
 */
assistantThreadSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: env.assistant.retentionDays * 24 * 60 * 60 },
);

export const AssistantThread = mongoose.model('AssistantThread', assistantThreadSchema);

export default AssistantThread;
