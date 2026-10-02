/**
 * Tenant-scoped data access.
 *
 * `resolveTenant` establishes which school a request belongs to. This is the
 * other half: it makes it hard to *write a query* that escapes that school.
 *
 * Every method takes a context carrying `schoolId` and injects it into the
 * filter. A caller cannot opt out — passing `schoolId` in the filter is
 * overwritten, not merged — so the only way to read across tenants is the
 * explicit `unscoped` escape hatch, which is greppable and used in exactly the
 * places that should have it.
 *
 * Three layers protect the boundary, deliberately: middleware, this repository,
 * and relationship checks in services. Any one of them failing should still
 * leave a child's location invisible to the wrong school.
 */
import { AppError, notFound } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { parsePagination, parseSort } from '../utils/pagination.js';
import mongoose from 'mongoose';

/**
 * @typedef {object} TenantContext
 * @property {string} schoolId
 * @property {object} [actor] the authenticated principal, for relationship scoping
 */

export class TenantRepository {
  /**
   * @param {import('mongoose').Model} model
   * @param {object} [options]
   * @param {string[]} [options.sortable] allowlisted sort fields
   * @param {string[]} [options.searchable] fields a text search covers
   * @param {string}   [options.resourceName] used in "not found" messages
   */
  constructor(model, { sortable = ['createdAt'], searchable = [], resourceName } = {}) {
    this.model = model;
    this.sortable = sortable;
    this.searchable = searchable;
    this.resourceName = resourceName ?? model.modelName;
  }

  /**
   * Force the tenant onto a filter.
   *
   * Spread order is the point: `schoolId` goes *after* the caller's filter, so a
   * client-supplied one cannot survive even if it reached this far.
   */
  scope(ctx, filter = {}) {
    if (!ctx?.schoolId) {
      throw new AppError(ERROR_CODES.TENANT_REQUIRED, 'No school context for this query.');
    }
    return { ...filter, schoolId: new mongoose.Types.ObjectId(String(ctx.schoolId)) };
  }

  /**
   * Resolve a public identifier or an ObjectId to a filter fragment.
   * Resources are addressed by `publicId` in URLs (ADR-017), but internal
   * callers hold ObjectIds, so both are accepted.
   */
  static identify(id) {
    return mongoose.isValidObjectId(id) ? { _id: id } : { publicId: String(id).toUpperCase() };
  }

  /* ---------------------------------------------------------------------- */
  /* Reads                                                                  */
  /* ---------------------------------------------------------------------- */

  findById(ctx, id, { select, populate, lean = true } = {}) {
    let query = this.model.findOne(this.scope(ctx, TenantRepository.identify(id)));
    if (select) query = query.select(select);
    if (populate) query = query.populate(populate);
    return lean ? query.lean() : query;
  }

  /**
   * Like `findById`, but throws instead of returning null.
   *
   * The message says "not found" even when the record exists in another school.
   * Saying "forbidden" would confirm it exists, which is a disclosure in itself.
   */
  async findByIdOrFail(ctx, id, options) {
    const doc = await this.findById(ctx, id, options);
    if (!doc) throw notFound(this.resourceName);
    return doc;
  }

  findOne(ctx, filter, { select, populate, lean = true } = {}) {
    let query = this.model.findOne(this.scope(ctx, filter));
    if (select) query = query.select(select);
    if (populate) query = query.populate(populate);
    return lean ? query.lean() : query;
  }

  /**
   * Paginated list.
   *
   * Pagination is mandatory on collections (docs/API.md), and sort fields are
   * allowlisted — an unchecked `sort` lets a caller order by a field they
   * cannot read and infer its values from the ordering.
   */
  async list(ctx, { filter = {}, query = {}, select, populate, defaultSort } = {}) {
    const { page, limit, skip } = parsePagination(query);
    const sort = parseSort(query.sort, this.sortable, defaultSort ?? { createdAt: -1 });

    const scoped = this.scope(ctx, { ...filter, ...this.searchFilter(query.q) });

    const [items, total] = await Promise.all([
      this.model
        .find(scoped)
        .select(select)
        .populate(populate ?? [])
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      this.model.countDocuments(scoped),
    ]);

    return { items, total, page, limit };
  }

  /**
   * Build a search fragment across the allowlisted fields.
   * The term is escaped before it becomes a regex: user input must never be
   * able to supply a catastrophically backtracking pattern.
   */
  searchFilter(term) {
    const q = typeof term === 'string' ? term.trim() : '';
    if (!q || this.searchable.length === 0) return {};

    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    return { $or: this.searchable.map((field) => ({ [field]: regex })) };
  }

  /**
   * An unpaginated read for a filter the caller already bounded — resolving a
   * known set of ids, typically. Takes a hard `limit` anyway, because
   * "bounded by the caller" is an assumption and this returns documents.
   */
  findMany(ctx, filter, { select, sort, limit = 500, lean = true } = {}) {
    let query = this.model.find(this.scope(ctx, filter)).limit(limit);
    if (select) query = query.select(select);
    if (sort) query = query.sort(sort);
    return lean ? query.lean() : query;
  }

  count(ctx, filter = {}) {
    return this.model.countDocuments(this.scope(ctx, filter));
  }

  exists(ctx, filter) {
    return this.model.exists(this.scope(ctx, filter));
  }

  /* ---------------------------------------------------------------------- */
  /* Writes                                                                 */
  /* ---------------------------------------------------------------------- */

  /** The tenant is stamped from context, never taken from the payload. */
  async create(ctx, data, { session } = {}) {
    if (!ctx?.schoolId) {
      throw new AppError(ERROR_CODES.TENANT_REQUIRED, 'No school context for this write.');
    }
    const [doc] = await this.model.create([{ ...data, schoolId: ctx.schoolId }], session ? { session } : {});
    return doc;
  }

  /**
   * Update by id, scoped to the tenant.
   *
   * `schoolId` is stripped from the payload: moving a record between schools is
   * not an update, and allowing it here would be a quiet way across the boundary.
   */
  async updateById(ctx, id, data, { session, select } = {}) {
    const { schoolId: _ignored, _id: _alsoIgnored, publicId: _immutable, ...safe } = data;

    const doc = await this.model
      .findOneAndUpdate(this.scope(ctx, TenantRepository.identify(id)), { $set: safe }, {
        new: true,
        runValidators: true,
        session,
      })
      .select(select)
      .lean();

    if (!doc) throw notFound(this.resourceName);
    return doc;
  }

  /**
   * Soft delete. There is no hard delete on this base class on purpose: an
   * operational record that vanishes takes its history with it, and
   * docs/SECURITY.md requires safety records to be retained under policy.
   */
  deactivate(ctx, id, { reason, actorId, session } = {}) {
    return this.updateById(
      ctx,
      id,
      {
        isActive: false,
        deactivatedAt: new Date(),
        deactivatedReason: reason,
        deactivatedBy: actorId,
      },
      { session },
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Escape hatch                                                           */
  /* ---------------------------------------------------------------------- */

  /**
   * The underlying model with no tenant scoping.
   *
   * For the few genuinely cross-tenant jobs — platform analytics, background
   * workers sweeping every school, the seeder. Named so that it stands out in a
   * diff and in a grep; if this appears in a request-handling path, that is the
   * bug.
   */
  get unscoped() {
    return this.model;
  }
}

/** Convenience factory. */
export const tenantRepository = (model, options) => new TenantRepository(model, options);

export default TenantRepository;
