'use strict';
// Por dónde entra una venta (canal) y con qué se paga (método). Son listas cerradas: los reportes cuentan por ellas,
// así que "WhatsApp", "whatsapp" y "Wasap" no pueden convertirse en tres canales distintos.

// Nombre que ve la persona, por cada canal. El canal "web" solo lo pone el sistema: es el de los pedidos hechos por el cliente.
const CANALES = {
  web: 'Web',
  tienda: 'Tienda',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  telefono: 'Teléfono',
  otro: 'Otro',
};
const CANALES_DEL_PERSONAL = Object.keys(CANALES).filter((c) => c !== 'web');
const CANAL_POR_DEFECTO = 'tienda';

// Métodos con los que el personal registra un pago. "Por confirmar" no está: es lo que queda cuando paga un cliente
// y nadie ha revisado todavía el dinero, no una forma de pagar.
const METODOS = ['Efectivo', 'Tarjeta', 'Transferencia', 'Nequi', 'Daviplata', 'Contra entrega', 'Otro'];
const POR_CONFIRMAR = 'Por confirmar';

// Devuelve el canal si es uno de los que elige el personal; si no, null. Distingue mayúsculas a propósito:
// el formulario manda siempre el código en minúsculas, y algo distinto es un error de quien llama a la API.
function canalDelPersonal(valor) {
  return typeof valor === 'string' && CANALES_DEL_PERSONAL.includes(valor) ? valor : null;
}

// Devuelve el método con su escritura oficial ("tarjeta " -> "Tarjeta") o null si no es uno de la lista.
function metodoDe(valor) {
  if (typeof valor !== 'string') return null;
  const buscado = valor.trim().toLocaleLowerCase('es');
  return METODOS.find((m) => m.toLocaleLowerCase('es') === buscado) || null;
}

module.exports = { CANALES, CANALES_DEL_PERSONAL, CANAL_POR_DEFECTO, METODOS, POR_CONFIRMAR, canalDelPersonal, metodoDe };
