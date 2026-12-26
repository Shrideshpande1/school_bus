/**
 * Which branches of the chart a caller is allowed to see.
 *
 * The chart is one read that spans eleven collections, so `authorize()` on the
 * route can only ask the coarse question — may this person open a chart at all.
 * Which *branches* it contains is this table's job, and it is answered against
 * the same permission strings every other read uses, so a transport manager's
 * chart and their directories agree about what exists.
 *
 * Two properties make it hold:
 *
 *   - **Gate before querying.** A branch the caller cannot see costs no query,
 *     rather than a query whose result is thrown away. That is what takes a
 *     contractor's root tree from thirteen reads to six.
 *   - **Fail closed.** A context with no actor — a background job, a caller
 *     that forgot — holds nothing, so every optional branch is pruned. The
 *     alternative failure mode is handing out a whole school.
 *
 * This is necessary and not sufficient, like every permission check in the
 * product: a contractor is additionally narrowed by `ctx.scope`, and the
 * repositories narrow again below that (ADR-009, docs/RBAC.md).
 */

/** Does this caller hold all of these? */
export const may = (ctx, ...permissions) =>
  permissions.every((permission) => ctx?.actor?.permissions?.has(permission) === true);

/**
 * Is this caller a contractor, and therefore confined to their own firm?
 *
 * `ctx.scope` is set by `resolveTenant` only for a principal with a
 * `contractorId`. A school administrator and a transport manager have none, so
 * this is false for them and the school-wide branches build as normal.
 */
export const isContractor = (ctx) => Boolean(ctx?.scope);
