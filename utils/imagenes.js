// Fotos guardadas en la base: reconocer el formato por su contenido, guardar, borrar y servir desde una memoria pequeña.
const crypto = require('crypto');

// El formato se decide por los primeros bytes del archivo, no por el nombre ni por lo que diga el navegador.
// SVG no se admite a propósito: puede llevar scripts.
const FIRMAS = [
  ['image/jpeg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/gif', (b) => b.length > 6 && ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1'))],
  ['image/webp', (b) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
];

const MENSAJE_FORMATO = 'El archivo no es una imagen válida (solo JPG, PNG, WEBP o GIF)';
const RUTA = /^\/imagenes\/(\d{1,10})$/;

function tipoDe(buffer) {
  const firma = Buffer.isBuffer(buffer) ? FIRMAS.find(([, coincide]) => coincide(buffer)) : null;
  return firma ? firma[0] : null;
}

// Memoria de las últimas fotos servidas (las de la tienda se piden una y otra vez). Una foto nunca cambia: si se
// reemplaza, es otra foto con otro número; al borrarla se saca de la memoria.
const MAX_BYTES = 24 * 1024 * 1024;
const memoria = new Map();
let usados = 0;

function recordar(id, foto) {
  memoria.set(id, foto);
  usados += foto.datos.length;
  while (usados > MAX_BYTES && memoria.size) {
    const [clave, vieja] = memoria.entries().next().value;
    memoria.delete(clave);
    usados -= vieja.datos.length;
  }
}

function olvidar(id) {
  const foto = memoria.get(id);
  if (!foto) return;
  memoria.delete(id);
  usados -= foto.datos.length;
}

// Guarda la foto y devuelve la ruta con la que se pide (/imagenes/12). Se puede llamar dentro de una transacción.
async function guardarImagen(models, buffer, transaction) {
  const mime = tipoDe(buffer);
  if (!mime) {
    const error = new Error(MENSAJE_FORMATO);
    error.status = 400;
    throw error;
  }
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const imagen = await models.Imagen.create({ mime, hash, bytes: buffer.length, datos: buffer }, { transaction });
  return `/imagenes/${imagen.imagen_id}`;
}

// Borra la foto a la que apunta una ruta guardada en una prenda o en un perfil. Si la ruta es de otro tipo (por ejemplo
// una imagen fija de /images), no hace nada.
async function borrarImagen(models, ruta, transaction) {
  const m = RUTA.exec(ruta || '');
  if (!m) return false;
  const id = Number(m[1]);
  olvidar(id);
  await models.Imagen.destroy({ where: { imagen_id: id }, transaction });
  return true;
}

async function leerImagen(models, id) {
  const guardada = memoria.get(id);
  if (guardada) { // se vuelve a poner al final: la que menos se pide es la primera en salir
    memoria.delete(id);
    memoria.set(id, guardada);
    return guardada;
  }
  const imagen = await models.Imagen.findByPk(id);
  if (!imagen) return null;
  const foto = { mime: imagen.mime, hash: imagen.hash, datos: Buffer.from(imagen.datos) };
  recordar(id, foto);
  return foto;
}

module.exports = { tipoDe, guardarImagen, borrarImagen, leerImagen, MENSAJE_FORMATO, RUTA };
