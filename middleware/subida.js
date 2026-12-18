// Subida de imágenes: solo JPG, PNG, WEBP o GIF, de hasta 3 MB. El archivo llega a memoria y las rutas lo guardan
// en la base de datos (utils/imagenes.js), que además comprueba el formato por el contenido del archivo.
const multer = require('multer');

const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

module.exports = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 9 }, // la foto principal y hasta 8 fotos por color
  fileFilter: (req, file, cb) => {
    if (TIPOS.includes(file.mimetype)) return cb(null, true);
    const error = new Error('Solo se permiten imágenes JPG, PNG, WEBP o GIF');
    error.status = 400;
    return cb(error);
  },
});
