// Movimientos de inventario. Cada talla que ya tenía unidades empieza con un saldo inicial, para que desde ahora la suma
// de sus movimientos sea igual a su stock.
const { saldosIniciales } = require('../utils/inventario');

exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.MovimientoInventario);
  const n = await saldosIniciales(ctx.models);
  if (n) console.log(`Inventario: ${n} ${n === 1 ? 'talla empieza' : 'tallas empiezan'} con su saldo inicial.`);
};
