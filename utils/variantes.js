// Stock por talla. El total de la prenda (Productos.cantidad_stock) siempre es la suma de sus variantes.
const { entero } = require('./valores');
const { registrarMovimiento } = require('./inventario');

const MAX_TALLAS = 40; // caracteres de la lista "S,M,L" que se guarda en la prenda

const opciones = (texto) => (texto ? String(texto).split(',').map((x) => x.trim()).filter(Boolean) : []);

// Lee el stock por talla que llega del formulario: un objeto { S: 2, M: 0 } o su texto JSON.
// Devuelve { mapa } con las tallas en orden, o { error } con qué corregir.
function leerTallas(valor) {
  let datos = valor;
  if (typeof valor === 'string') {
    try { datos = JSON.parse(valor); } catch (_) { return { error: 'El stock por talla no tiene un formato válido' }; }
  }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { error: 'El stock por talla no tiene un formato válido' };
  const mapa = {};
  const claves = Object.keys(datos);
  if (!claves.length) return { error: 'Agrega al menos una talla con su stock' };
  if (claves.length > 20) return { error: 'Una prenda admite hasta 20 tallas' };
  for (const clave of claves) {
    const talla = clave.trim();
    if (claves.length > 1 && !talla) return { error: 'Escribe el nombre de cada talla' };
    if (talla.length > 10 || talla.includes(',')) return { error: `La talla "${talla}" no es válida (hasta 10 caracteres, sin comas)` };
    if (talla in mapa) return { error: `La talla "${talla}" está repetida` };
    const stock = typeof datos[clave] === 'string' && !datos[clave].trim() ? NaN : entero(datos[clave]);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) return { error: `El stock de la talla "${talla}" debe ser un número entero de 0 en adelante` };
    mapa[talla] = stock;
  }
  const lista = Object.keys(mapa).filter(Boolean).join(',');
  if (lista.length > MAX_TALLAS) return { error: `La lista de tallas admite hasta ${MAX_TALLAS} caracteres en total` };
  return { mapa };
}

// Reparte un total entre las tallas de una lista (para quien solo escribe "S,M" y un total).
function repartir(total, tallas) {
  const lista = tallas.length ? tallas : [''];
  const base = Math.floor(total / lista.length);
  const mapa = {};
  lista.forEach((t, i) => { mapa[t] = base + (i === 0 ? total - base * lista.length : 0); });
  return mapa;
}

// Guarda el stock por talla de una prenda (reemplaza las variantes) y deja el total y la lista de tallas al día.
// Cada talla que cambia de unidades queda anotada en los movimientos de inventario: contexto = { actor, tipo, motivo }.
async function guardarTallas(models, producto, mapa, transaction, contexto = {}) {
  const { Variante } = models;
  const { actor, tipo = 'ajuste', motivo = null } = contexto;
  const existentes = await Variante.findAll({ where: { producto_id: producto.producto_id }, transaction });
  for (const v of existentes) {
    if (v.talla in mapa) continue;
    await registrarMovimiento(models, { producto, talla: v.talla, cantidad: -v.stock, stock: 0, tipo: 'ajuste', motivo: 'Talla eliminada' }, actor, transaction);
    await v.destroy({ transaction });
  }
  for (const [talla, stock] of Object.entries(mapa)) {
    const actual = existentes.find((v) => v.talla === talla);
    const antes = actual ? actual.stock : 0;
    if (actual) await actual.update({ stock }, { transaction });
    else await Variante.create({ producto_id: producto.producto_id, talla, stock }, { transaction });
    await registrarMovimiento(models, { producto, talla, cantidad: stock - antes, stock, tipo, motivo }, actor, transaction);
  }
  await sincronizar(models, producto.producto_id, transaction);
}

// El total de la prenda es la suma de sus tallas; sin unidades queda agotada y con unidades vuelve a estar activa.
async function sincronizar(models, productoId, transaction) {
  const { Variante, Product } = models;
  const variantes = await Variante.findAll({ where: { producto_id: productoId }, order: [['variante_id', 'ASC']], transaction });
  const producto = await Product.findByPk(productoId, { transaction });
  if (!producto) return;
  const total = variantes.reduce((s, v) => s + v.stock, 0);
  const estado = total === 0 && producto.estado === 'activo' ? 'agotado' : (total > 0 && producto.estado === 'agotado' ? 'activo' : producto.estado);
  await producto.update({
    cantidad_stock: total,
    talla: variantes.map((v) => v.talla).filter(Boolean).join(',') || null,
    estado,
  }, { transaction });
  return total;
}

// La variante de una talla (con bloqueo dentro de una transacción). Sin talla se usa la de "talla única".
function varianteDe(models, productoId, talla, transaction) {
  return models.Variante.findOne({
    where: { producto_id: productoId, talla: talla || '' },
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
}

// Elige la talla de una línea: la que pidió el cliente (debe existir) o, si no pidió ninguna, la primera con unidades.
function resolverTalla(variantes, pedida) {
  const tallas = variantes.filter((v) => v.talla);
  if (pedida !== undefined && pedida !== null && String(pedida).trim()) {
    const buscada = String(pedida).trim();
    return variantes.find((v) => v.talla === buscada) || null;
  }
  if (!tallas.length) return variantes[0] || null;
  return tallas.find((v) => v.stock > 0) || tallas[0];
}

// Las unidades de un pedido vuelven al inventario, cada una a su talla (si la talla ya no existe, se vuelve a crear).
// contexto = { actor, motivo } para anotar la devolución en los movimientos de inventario.
async function devolverStock(models, ordenId, transaction, contexto = {}) {
  const { OrderDetail, Product, Variante } = models;
  const { actor, motivo = 'Pedido cancelado' } = contexto;
  const lineas = await OrderDetail.findAll({ where: { orden_id: ordenId }, transaction });
  const tocadas = new Set();
  for (const linea of lineas) {
    const producto = await Product.findByPk(linea.producto_id, { transaction });
    if (!producto) continue;
    const talla = linea.talla || '';
    const variante = await varianteDe(models, producto.producto_id, talla, transaction);
    const nuevoStock = (variante ? variante.stock : 0) + linea.cantidad;
    if (variante) await variante.update({ stock: nuevoStock }, { transaction });
    else await Variante.create({ producto_id: producto.producto_id, talla, stock: linea.cantidad }, { transaction });
    await registrarMovimiento(models, { producto, talla, cantidad: linea.cantidad, stock: nuevoStock, tipo: 'devolucion', motivo, orden_id: ordenId }, actor, transaction);
    tocadas.add(producto.producto_id);
  }
  for (const id of tocadas) await sincronizar(models, id, transaction);
}

// Prendas creadas antes del stock por talla: se reparte su stock entre las tallas de su lista.
async function rellenar(models) {
  const { Product, Variante } = models;
  const prendas = await Product.findAll({ attributes: ['producto_id', 'talla', 'cantidad_stock'] });
  let creadas = 0;
  for (const p of prendas) {
    if (await Variante.count({ where: { producto_id: p.producto_id } })) continue;
    const mapa = repartir(p.cantidad_stock || 0, opciones(p.talla));
    for (const [talla, stock] of Object.entries(mapa)) await Variante.create({ producto_id: p.producto_id, talla, stock });
    creadas++;
  }
  return creadas;
}

module.exports = { MAX_TALLAS, opciones, leerTallas, repartir, guardarTallas, sincronizar, varianteDe, resolverTalla, devolverStock, rellenar };
