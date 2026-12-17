// Huella corta de la contraseña guardada. Las sesiones (y el ticket del segundo paso) la llevan dentro: si la contraseña
// cambia, todo lo firmado antes deja de valer.
const crypto = require('crypto');

const huellaDeClave = (contrasenaCifrada) => crypto.createHash('sha256').update(String(contrasenaCifrada || '')).digest('hex').slice(0, 16);

module.exports = { huellaDeClave };
