/**
 * Async route wrapper.
 *
 * Express 4 does not catch rejections from async handlers: an unhandled one
 * leaves the request hanging until it times out, with nothing in the logs. Every
 * async controller is wrapped so rejections reach the centralized error handler.
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

export default asyncHandler;
