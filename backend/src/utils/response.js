/**
 * Response envelope.
 *
 * docs/API.md fixes the shape of every response. Controllers go through these
 * helpers so the contract cannot drift one endpoint at a time.
 *
 *   success  { success: true,  data, meta? }
 *   error    { success: false, error: { code, message, correlationId, details? } }
 */

export const ok = (res, data, meta) =>
  res.status(200).json({ success: true, data, ...(meta ? { meta } : {}) });

export const created = (res, data, meta) =>
  res.status(201).json({ success: true, data, ...(meta ? { meta } : {}) });

export const accepted = (res, data, meta) =>
  res.status(202).json({ success: true, data, ...(meta ? { meta } : {}) });

export const noContent = (res) => res.status(204).end();

/**
 * Paginated collection. `meta` always carries enough for a client to render
 * controls without a second request.
 */
export const page = (res, items, { total, page: pageNo, limit, ...rest } = {}) =>
  res.status(200).json({
    success: true,
    data: items,
    meta: {
      total,
      page: pageNo,
      limit,
      pageCount: limit > 0 ? Math.ceil(total / limit) : 0,
      hasMore: pageNo * limit < total,
      ...rest,
    },
  });

export default { ok, created, accepted, noContent, page };
