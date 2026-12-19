const multer = require('multer');
const { ZodError } = require('zod');
const config = require('../config/env');

class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function notFound(req, res) {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.path}` });
}

// Last middleware in the chain: every error leaves the API in the same shape.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  let message = err.message;
  let details = err.details;

  if (err instanceof ZodError) {
    status = 400;
    message = 'Validation failed';
    details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  } else if (err instanceof multer.MulterError) {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 2 MB)' : err.message;
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'Invalid JSON body';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Request body too large';
  } else if (err.code === 11000) {
    status = 409;
    message = 'Duplicate record';
  } else if (err.name === 'CastError' || err.name === 'ValidationError') {
    status = 400;
    message = 'Invalid data';
  }

  if (status >= 500) {
    (req.log || console).error({ err }, 'Unhandled error');
    if (config.isProd) message = 'Internal server error';
  }

  res.status(status).json({ success: false, message, ...(details && { details }) });
}

module.exports = { AppError, notFound, errorHandler };
