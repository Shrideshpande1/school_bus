/**
 * Files (`PL-27`, and the five rows that were blocked on it).
 *
 * Uploads are parsed into memory rather than to a temporary directory. A
 * 15MB ceiling makes that safe, and it means a file that is rejected — wrong
 * type, wrong owner, wrong school — never touches a disk at all, so there is
 * no half-written temporary file to clean up and nothing to leak if the
 * process dies between the two steps.
 *
 * There is no "list every file in the school" route. Files are listed by what
 * they are attached to, or by the family they were shared with, because an
 * unfiltered list of every document a school holds is exactly the read that
 * should not be one request away.
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';

import { authenticate, principalFromUser } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize } from '../../middleware/authorize.js';
import { validate, objectId } from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created } from '../../utils/response.js';
import { env } from '../../config/env.js';
import { validationError, forbidden } from '../../errors/AppError.js';
import { FILE_OWNER_TYPE, FILE_VISIBILITY } from '../../constants/domain.js';
import { User } from '../../models/User.js';
import * as files from '../../services/fileService.js';

const router = Router();

const idParam = z.object({ id: z.string().trim().min(3).max(24) });

/**
 * Send the bytes.
 *
 * Streamed through the application rather than redirecting into the bucket,
 * which is what keeps `PL-27`'s rule true: there is no URL that serves a
 * child's document to whoever happens to hold it.
 */
function send(res, file, body) {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', file.size);
  /*
   * `attachment`, always. An inline PDF or SVG renders in this API's own
   * origin, and a document somebody else uploaded is not something to run
   * scripts from — `docs/SECURITY.md`: never execute uploaded files.
   */
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${encodeURIComponent(file.originalName)}"`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');

  body.pipe(res);
}

/**
 * Download by signed link — its own router, mounted early.
 *
 * It has to be matched **before** the routers mounted at `'/'`, because each
 * of those applies `authenticate` at its own router level and in Express that
 * runs for every path under the mount, including ones it does not define. A
 * signed link reaching this file at all means it has already been refused by
 * whichever router happened to be registered first. `/platform` and the
 * organisation chart are hoisted in `index.js` for exactly this reason; this
 * is the third case of it.
 *
 * It is not a weaker door. The token names the user it was issued to and the
 * signature covers that name, so a forwarded link is useless to whoever it
 * was forwarded to; the account is re-loaded and re-checked, so a link issued
 * on Monday stops working when the account is suspended on Tuesday; and the
 * file's own `canRead` runs exactly as it does for a header request.
 *
 * A request with no token is left alone, falling through to the authenticated
 * route below.
 */
export const signedDownloadRoutes = Router();

signedDownloadRoutes.get(
  '/files/:id/download',
  validate({ params: idParam, query: z.object({ token: z.string().max(300).optional() }) }),
  asyncHandler(async (req, res, next) => {
    if (!req.query.token) return next();

    const userId = files.readDownloadToken(req.params.id, req.query.token);
    if (!userId) throw forbidden('That link has expired.');

    const user = await User.findById(userId);
    const principal = principalFromUser(user);
    if (!principal) throw forbidden('That link is no longer valid.');

    const ctx = { schoolId: principal.schoolId, actor: principal, scope: null };
    const { file, body } = await files.openForDownload(ctx, req.params.id, { req });

    return send(res, file, body);
  }),
);

router.use(authenticate, resolveTenant, requireTenant);

/**
 * One file per request, held in memory, capped.
 *
 * `fileSize` is the real defence: without it a single request can exhaust the
 * process. `files: 1` stops a caller sending a thousand small ones instead.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.storage.maxBytes, files: 1, fields: 20 },
});

/** Multer's own errors are not AppErrors, so they are translated here. */
const receiveFile = (req, res, next) =>
  upload.single('file')(req, res, (err) => {
    if (!err) return next();

    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(
        validationError(
          { file: 'Too large.' },
          `That file is larger than the ${Math.round(env.storage.maxBytes / 1024 / 1024)}MB limit.`,
        ),
      );
    }

    return next(validationError({ file: err.message }, 'That upload could not be read.'));
  });

/**
 * Multipart fields arrive as strings, so dates and booleans are coerced here
 * rather than trusted. A blank string is an absent value, not an invalid one.
 */
const blankToUndefined = (v) => (v === '' || v === undefined ? undefined : v);

const uploadBody = z.object({
  ownerType: z.enum(Object.values(FILE_OWNER_TYPE)),
  ownerId: z.preprocess(blankToUndefined, objectId.optional()),
  visibility: z.enum(Object.values(FILE_VISIBILITY)).default(FILE_VISIBILITY.STAFF),
  label: z.preprocess(blankToUndefined, z.string().trim().max(160).optional()),
  note: z.preprocess(blankToUndefined, z.string().trim().max(1000).optional()),
  documentKind: z.preprocess(blankToUndefined, z.string().trim().max(60).optional()),
  issuedOn: z.preprocess(blankToUndefined, z.coerce.date().optional()),
  expiresOn: z.preprocess(blankToUndefined, z.coerce.date().optional()),
});

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/** Declared before `/files/:id` so the literal paths win. */
router.get(
  '/me/files',
  authorize(P.FILE_VIEW),
  asyncHandler(async (req, res) =>
    ok(res, await files.listForFamily(contextFrom(req), req.user.id)),
  ),
);

/** Documents due to lapse (`SC-22`, `CO-04`). */
router.get(
  '/files/expiring',
  authorize(P.FILE_VIEW),
  validate({ query: z.object({ withinDays: z.coerce.number().int().min(1).max(365).default(30) }) }),
  asyncHandler(async (req, res) => ok(res, await files.expiring(contextFrom(req), req.query))),
);

router.get(
  '/files',
  authorize(P.FILE_VIEW),
  validate({
    query: z.object({
      ownerType: z.enum(Object.values(FILE_OWNER_TYPE)).optional(),
      ownerId: objectId.optional(),
      visibility: z.enum(Object.values(FILE_VISIBILITY)).optional(),
      expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await files.listFor(contextFrom(req), req.query))),
);

router.get(
  '/files/:id',
  authorize(P.FILE_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => ok(res, await files.getOne(contextFrom(req), req.params.id))),
);

/** The ordinary path: a signed-in caller with an Authorization header. */
router.get(
  '/files/:id/download',
  authorize(P.FILE_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const { file, body } = await files.openForDownload(contextFrom(req), req.params.id, { req });
    return send(res, file, body);
  }),
);

/**
 * A short-lived link.
 *
 * For the cases that cannot send an Authorization header — an `<img>`, a new
 * tab, a print view. Issuing one runs the same read check as downloading, so
 * a link can never be minted for a file the asker could not already fetch.
 */
router.post(
  '/files/:id/link',
  authorize(P.FILE_VIEW),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => ok(res, await files.signDownload(contextFrom(req), req.params.id))),
);

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

router.post(
  '/files',
  writeLimiter,
  authorize(P.FILE_UPLOAD),
  receiveFile,
  validate({ body: uploadBody }),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw validationError({ file: 'Required.' }, 'No file was attached to that upload.');
    }

    return created(
      res,
      await files.upload(
        contextFrom(req),
        {
          buffer: req.file.buffer,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
        },
        req.body,
        { req },
      ),
    );
  }),
);

/** Re-label, re-date, or change who can see it (`SC-28`). */
router.patch(
  '/files/:id',
  writeLimiter,
  authorize(P.FILE_MANAGE),
  validate({
    params: idParam,
    body: z.object({
      label: z.string().trim().max(160).optional(),
      note: z.string().trim().max(1000).optional(),
      visibility: z.enum(Object.values(FILE_VISIBILITY)).optional(),
      documentKind: z.string().trim().max(60).optional(),
      issuedOn: z.coerce.date().nullable().optional(),
      expiresOn: z.coerce.date().nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await files.update(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

router.delete(
  '/files/:id',
  writeLimiter,
  authorize(P.FILE_MANAGE),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => ok(res, await files.remove(contextFrom(req), req.params.id, { req }))),
);

export default router;
