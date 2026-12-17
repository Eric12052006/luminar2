// Correos electrónicos: se guardan y se buscan siempre sin espacios y en minúsculas.
const { where, fn, col } = require('sequelize');

const FORMATO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizarCorreo(valor) {
  return typeof valor === 'string' ? valor.trim().toLowerCase() : '';
}

function correoValido(valor) {
  const correo = normalizarCorreo(valor);
  return correo.length <= 254 && FORMATO.test(correo);
}

// Condición para buscar por correo sin importar mayúsculas ni espacios (también en cuentas guardadas antes de esta regla).
function porCorreo(valor) {
  return where(fn('lower', fn('trim', col('correo_electronico'))), normalizarCorreo(valor));
}

module.exports = { normalizarCorreo, correoValido, porCorreo };
