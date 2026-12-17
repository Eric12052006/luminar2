// Movimientos de inventario: cada cambio de unidades queda anotado dentro de la misma transacción que lo causa.
// Para cada talla, la suma de sus movimientos es siempre igual a su stock.
const { Op } = require('sequelize');
const { SISTEMA } = require('./historial');

const TIPOS = ['inicial', 'venta', 'devolucion', 'ajuste', 'baja'];
const MOTIVO_SALDO = 'Saldo al activar el historial de inventario';

// Anota un movimiento. `cantidad` es lo que entró (+) o salió (-); `stock` es lo que queda de esa talla. Sin cambio no anota nada.
async function registrarMovimiento(models, { producto, talla = '', cantidad, stock, tipo, motivo = null, orden_id = null }, actor, transaction) {
  if (!cantidad) return null;
  const a = actor || SISTEMA;
  return models.MovimientoInventario.create({
    producto_id: producto.producto_id,
    producto_nombre: String(producto.nombre_producto || '').slice(0, 100),
    talla: talla || '',
    cantidad,
    stock_resultante: stock,
    tipo,
    motivo: motivo ? String(motivo).slice(0, 100) : null,
    orden_id,
    usuario_id: a.usuario_id,
    responsable: a.responsable,
    fecha: new Date(),
  }, { transaction });
}

// Para las tallas que ya tenían unidades y todavía no tienen ningún movimiento: anota esas unidades como saldo inicial,
// así la suma de los movimientos coincide con el stock. Se puede repetir sin duplicar nada. Devuelve cuántas anotó.
async function saldosIniciales(models, { motivo = MOTIVO_SALDO, transaction } = {}) {
  const { Variante, Product, MovimientoInventario } = models;
  const variantes = await Variante.findAll({ attributes: ['producto_id', 'talla', 'stock'], where: { stock: { [Op.gt]: 0 } }, transaction, raw: true });
  if (!variantes.length) return 0;
  const anotadas = new Set((await MovimientoInventario.findAll({ attributes: ['producto_id', 'talla'], group: ['producto_id', 'talla'], transaction, raw: true }))
    .map((m) => `${m.producto_id}|${m.talla}`));
  const nombres = new Map((await Product.findAll({ attributes: ['producto_id', 'nombre_producto'], transaction, raw: true })).map((p) => [p.producto_id, p.nombre_producto]));
  const ahora = new Date();
  const filas = variantes.filter((v) => !anotadas.has(`${v.producto_id}|${v.talla}`)).map((v) => ({
    producto_id: v.producto_id,
    producto_nombre: String(nombres.get(v.producto_id) || '').slice(0, 100),
    talla: v.talla || '',
    cantidad: v.stock,
    stock_resultante: v.stock,
    tipo: 'inicial',
    motivo,
    orden_id: null,
    usuario_id: null,
    responsable: null,
    fecha: ahora,
  }));
  if (filas.length) await MovimientoInventario.bulkCreate(filas, { transaction });
  return filas.length;
}

module.exports = { TIPOS, MOTIVO_SALDO, registrarMovimiento, saldosIniciales };
