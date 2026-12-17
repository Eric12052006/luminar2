// Movimientos de inventario: solo se consultan. Los crea el propio sistema cuando cambia el stock
// (venta, devolución, ajuste, baja); ninguna pantalla ni ruta los escribe a mano.
const express = require('express');
const { Op } = require('sequelize');
const { TIPOS } = require('../utils/inventario');
const { esFechaValida, rangoDeDias } = require('../utils/fechas');

const MAX_POR_PAGINA = 200;
const entero = (texto) => (/^\d{1,9}$/.test(texto) ? Number(texto) : NaN);

module.exports = (models) => {
  const { MovimientoInventario, Order } = models;
  const router = express.Router();

  // GET /movimientos?producto_id=&talla=&tipo=&desde=&hasta=&pagina=&limite=
  // Del más reciente al más antiguo. "desde" y "hasta" son días completos en la hora de Colombia.
  router.get('/movimientos', async (req, res) => {
    const q = req.query;
    const mal = (mensaje) => res.status(400).json({ message: mensaje });
    if (Object.values(q).some((v) => typeof v !== 'string')) return mal('Los parámetros de la consulta no son válidos');
    try {
      const donde = {};
      if (q.producto_id !== undefined) {
        const id = entero(q.producto_id);
        if (!(id >= 1)) return mal('El número de prenda no es válido');
        donde.producto_id = id;
      }
      if (q.talla) {
        if (q.talla.length > 10) return mal('La talla no es válida');
        donde.talla = q.talla;
      }
      if (q.tipo) {
        if (!TIPOS.includes(q.tipo)) return mal('El tipo de movimiento no es válido');
        donde.tipo = q.tipo;
      }
      for (const campo of ['desde', 'hasta']) {
        if (q[campo] && !esFechaValida(q[campo])) return mal(`La fecha "${campo}" no es válida (usa AAAA-MM-DD)`);
      }
      const { desde, hasta } = rangoDeDias(q.desde || undefined, q.hasta || undefined);
      if (desde || hasta) donde.fecha = { ...(desde ? { [Op.gte]: desde } : {}), ...(hasta ? { [Op.lt]: hasta } : {}) };

      let pagina = 1;
      if (q.pagina !== undefined) { pagina = entero(q.pagina); if (!(pagina >= 1)) return mal('La página no es válida'); }
      let limite = 50;
      if (q.limite !== undefined) { limite = entero(q.limite); if (!(limite >= 1)) return mal('El límite no es válido'); }
      limite = Math.min(limite, MAX_POR_PAGINA);

      const { count, rows } = await MovimientoInventario.findAndCountAll({
        where: donde, order: [['fecha', 'DESC'], ['movimiento_id', 'DESC']], limit: limite, offset: (pagina - 1) * limite,
      });
      const ids = [...new Set(rows.map((m) => m.orden_id).filter(Boolean))];
      const ordenes = ids.length ? await Order.findAll({ where: { orden_id: ids }, attributes: ['orden_id', 'codigo_orden'], raw: true }) : [];
      const codigos = new Map(ordenes.map((o) => [o.orden_id, o.codigo_orden]));
      res.json({
        total: count, pagina, limite,
        movimientos: rows.map((m) => ({
          movimiento_id: m.movimiento_id, producto_id: m.producto_id, producto: m.producto_nombre, talla: m.talla,
          cantidad: m.cantidad, stock_resultante: m.stock_resultante, tipo: m.tipo, motivo: m.motivo,
          orden_id: m.orden_id, codigo_orden: m.orden_id ? codigos.get(m.orden_id) || null : null,
          responsable: m.responsable, quien: m.responsable || 'Sistema', fecha: m.fecha,
        })),
      });
    } catch (error) {
      console.error('Error al leer los movimientos de inventario:', error);
      res.status(500).json({ message: 'No se pudieron leer los movimientos de inventario' });
    }
  });

  return router;
};
