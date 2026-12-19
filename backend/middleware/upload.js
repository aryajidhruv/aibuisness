const path = require('path');
const multer = require('multer');
const { AppError } = require('./errorHandler');

const CSV_MIME = new Set(['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain']);

// Kept in memory (2 MB cap): no temp files to leak or forget to delete.
const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const isCsv = path.extname(file.originalname).toLowerCase() === '.csv' && CSV_MIME.has(file.mimetype);
    cb(isCsv ? null : new AppError(400, 'Only .csv files are allowed'), isCsv);
  },
}).single('file');

module.exports = { csvUpload };
