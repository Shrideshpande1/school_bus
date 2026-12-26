/**
 * What a request for a lazy branch of the organisation chart may say.
 *
 * The group is an enum rather than a parsed string. Dispatching on the first
 * token of something a client sent is a dispatch on attacker input; checking it
 * against a closed list before the handler runs is not, and `validate` replaces
 * `req.params` with what it parsed, so an unlisted group never reaches the
 * dispatch table at all — it is a 422 from the middleware.
 */
import { z } from 'zod';

import { objectId, resourceId } from '../middleware/validate.js';
import { GROUP } from '../services/orgChart/nodes.js';

export const groupParams = z.object({
  group: z.enum(Object.values(GROUP)),
  /** A publicId or an ObjectId — both are accepted everywhere (ADR-017). */
  id: resourceId,
});

/**
 * Narrower than the shared `paginationQuery`, on purpose.
 *
 * No `sort`: the chart's ordering is the server's to decide, and a sort
 * parameter would let a caller order a group by a field they are not allowed to
 * read and infer its values from the ordering. No `q` either — a searchable
 * roll is the student directory, which exists already and is permissioned on
 * its own terms.
 */
export const groupQuery = z.object({
  page: z.coerce.number().int().positive().max(1000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
});

/**
 * Finding a record anywhere in the school.
 *
 * The term is escaped into a regex by the repositories' own `searchFilter`, so
 * it never becomes syntax.
 *
 * Either a term or a filter is required, and a term on its own is at least two
 * characters: one matches most of a school, and the answer is both useless to
 * read and expensive to build. With a filter there is no minimum, because
 * "every child in 7-B" is a question worth asking with no term at all.
 */
export const searchQuery = z
  .object({
    q: z.string().trim().max(80).optional(),
    /** Which kinds to look in, as the chart names them. Empty means all. */
    kinds: z
      .string()
      .max(300)
      .optional()
      .transform((value) => (value ? value.split(',').map((k) => k.trim()).filter(Boolean) : [])),
    /**
     * Narrowing, by whatever the chosen kind is narrowed by.
     *
     * One parameter per relationship rather than a generic filter bag: each is
     * validated as the kind of identifier it is, and a caller cannot invent a
     * field to filter by — which is the same reason list endpoints take an
     * allowlisted `filterSpec` rather than the query string.
     */
    classId: resourceId.optional(),
    sectionId: objectId.optional(),
    contractorId: resourceId.optional(),
    routeId: resourceId.optional(),
    busId: resourceId.optional(),
    /*
     * Up to a hundred, because with one kind chosen the result *is* a list —
     * a register to pick a name out of — and a class can run past thirty.
     */
    limit: z.coerce.number().int().positive().max(100).default(20),
  })
  .refine(
    (v) =>
      (v.q && v.q.length >= 2) ||
      v.kinds.length ||
      v.classId ||
      v.contractorId ||
      v.routeId ||
      v.busId,
    {
      message: 'Search for at least two characters, or choose a filter.',
      path: ['q'],
    },
  );

export default { groupParams, groupQuery, searchQuery };
