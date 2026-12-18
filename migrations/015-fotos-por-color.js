// Varias fotos por prenda, cada una con su color. Crea la tabla y pasa a ella la foto de siempre de cada prenda como su primera foto.
// Si la prenda tiene un solo color, esa foto toma ese color; si tiene varios (o ninguno), queda sin color (se ve con cualquiera).
exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.FotoProducto);
  const { FotoProducto } = ctx.models;
  const prendas = await ctx.sequelize.query('SELECT producto_id, imagenes, color FROM Productos', { type: ctx.sequelize.QueryTypes.SELECT });
  const yaTienen = new Set((await FotoProducto.findAll({ attributes: ['producto_id'] })).map((f) => f.producto_id));
  const filas = [];
  for (const prenda of prendas) {
    const valor = String(prenda.imagenes || '').trim();
    if (!valor || yaTienen.has(prenda.producto_id)) continue;
    let rutas = [valor];
    if (valor.startsWith('[')) {
      try { rutas = JSON.parse(valor); } catch (_) { rutas = []; }
    }
    const colores = String(prenda.color || '').split(',').map((c) => c.trim()).filter(Boolean);
    const color = colores.length === 1 ? colores[0] : null;
    rutas.filter((r) => typeof r === 'string' && r).forEach((ruta, orden) => filas.push({ producto_id: prenda.producto_id, ruta: ruta.slice(0, 255), color, orden }));
  }
  if (filas.length) await FotoProducto.bulkCreate(filas);
};
