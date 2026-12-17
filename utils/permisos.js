// Permisos de cada usuario del panel. El administrador los tiene todos; el personal tiene los que se le asignen.
const CATALOGO = [
  { clave: 'ventas.ver', grupo: 'Ventas', texto: 'Ver ventas y pagos' },
  { clave: 'ventas.crear', grupo: 'Ventas', texto: 'Registrar ventas nuevas' },
  { clave: 'ventas.gestionar', grupo: 'Ventas', texto: 'Cambiar el estado de una venta, cancelarla o borrarla' },
  { clave: 'productos.ver', grupo: 'Productos', texto: 'Ver el inventario' },
  { clave: 'productos.editar', grupo: 'Productos', texto: 'Crear, editar y borrar prendas y categorías' },
  { clave: 'clientes.ver', grupo: 'Clientes', texto: 'Ver la lista de clientes' },
  { clave: 'clientes.editar', grupo: 'Clientes', texto: 'Crear, editar y borrar clientes' },
  { clave: 'reportes.ver', grupo: 'Reportes', texto: 'Ver reportes y descargar el CSV' },
];
const CLAVES = CATALOGO.map((p) => p.clave);
// Lo que tenía un vendedor antes de que los permisos fueran por usuario.
const PREDETERMINADOS = ['ventas.ver', 'ventas.crear', 'ventas.gestionar', 'productos.ver', 'productos.editar', 'clientes.ver', 'clientes.editar'];
// Permisos que no tienen sentido sin otro: editar implica ver.
const IMPLICA = { 'ventas.gestionar': 'ventas.ver', 'productos.editar': 'productos.ver', 'clientes.editar': 'clientes.ver' };
const SOLO_ADMIN = 'usuarios.gestionar';

// Deja solo claves válidas, sin repetir y con lo que cada una implica. Devuelve null si no llegó una lista.
function normalizar(lista) {
  if (!Array.isArray(lista)) return null;
  const set = new Set(lista.filter((c) => typeof c === 'string' && CLAVES.includes(c)));
  for (const c of [...set]) if (IMPLICA[c]) set.add(IMPLICA[c]);
  return CLAVES.filter((c) => set.has(c));
}

// Lo que se guarda en la base: un texto JSON, o null para "los predeterminados".
function guardable(lista) {
  const limpia = normalizar(lista);
  return limpia ? JSON.stringify(limpia) : null;
}

function leerGuardado(texto) {
  if (!texto) return null;
  try { return normalizar(JSON.parse(texto)); } catch (_) { return null; }
}

// Permisos reales de una cuenta según su nivel de acceso (1 solo tienda, 2 panel con permisos, 3 administrador).
function efectivos(rolId, guardado) {
  if (rolId === 3) return [...CLAVES, SOLO_ADMIN];
  if (rolId !== 2) return [];
  return leerGuardado(guardado) || [...PREDETERMINADOS];
}

module.exports = { CATALOGO, CLAVES, PREDETERMINADOS, SOLO_ADMIN, normalizar, guardable, leerGuardado, efectivos };
