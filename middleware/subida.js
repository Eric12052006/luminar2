// Subida de imágenes: solo JPG, PNG, WEBP o GIF, de hasta 3 MB, con un nombre aleatorio.
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const EXTENSIONES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

module.exports = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, '../public/images')),
    filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + EXTENSIONES[file.mimetype]),
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (EXTENSIONES[file.mimetype]) return cb(null, true);
    const error = new Error('Solo se permiten imágenes JPG, PNG, WEBP o GIF');
    error.status = 400;
    return cb(error);
  },
});
