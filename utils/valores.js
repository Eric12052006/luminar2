// Convierte un id o una cantidad que llega del cliente en número; devuelve NaN si no es un número claro.
// Solo acepta números y textos con dígitos: los objetos, listas y booleanos no pasan por números.
function entero(valor) {
  if (typeof valor === 'number') return valor;
  if (typeof valor === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(valor)) return Number(valor);
  return NaN;
}

module.exports = { entero };
