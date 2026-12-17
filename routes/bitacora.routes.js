// Bitácora de cambios: solo se consulta, y solo el administrador. Las anotaciones las crea el propio sistema cuando
// alguien del personal cambia algo (utils/bitacora.js); ninguna pantalla ni ruta las escribe, edita o borra.
const express = require('express');
const { Op } = require('sequelize');
const { ACCIONES, ENTIDADES } = require('../utils/bitacora');
const { esFechaValida, rangoDeDias } = require('../utils/fechas');

const MAX_POR_PAGINA = 100;
const entero = (texto) => (/^\d{1,9}$/.test(texto) ? Number(texto) : NaN);

module.exports = (models) => {
  const { Bitacora } = models;
  const router = express.Router();

  // GET /?entidad=&entidad_id=&accion=&usuario_id=&desde=&hasta=&pagina=&limite=
  // De la más reciente a la más antigua. "desde" y "hasta" son días completos en la hora de Colombia.
  router.get('/', async (req, res) => {
    const q = req.query;
    const mal = (mensaje) => res.status(400).json({ message: mensaje });
    if (Object.values(q).some((v) => typeof v !== 'string')) return mal('Los parámetros de la consulta no son válidos');
    try {
      const donde = {};
      if (q.entidad) {
        if (!ENTIDADES.includes(q.entidad)) return mal('La entidad no es válida');
        donde.entidad = q.entidad;
      }
      if (q.entidad_id !== undefined) {
        const id = entero(q.entidad_id);
        if (!(id >= 1)) return mal('El número no es válido');
        donde.entidad_id = id;
      }
      if (q.accion) {
        if (!ACCIONES[q.accion]) return mal('La acción no es válida');
        donde.accion = q.accion;
      }
      if (q.usuario_id !== undefined) {
        const id = entero(q.usuario_id);
        if (!(id >= 1)) return mal('El número de la persona no es válido');
        donde.usuario_id = id;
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

      const { count, rows } = await Bitacora.findAndCountAll({
        where: donde, order: [['fecha', 'DESC'], ['bitacora_id', 'DESC']], limit: limite, offset: (pagina - 1) * limite,
      });
      res.json({
        total: count, pagina, limite,
        registros: rows.map((r) => {
          let detalle = null;
          try { detalle = r.detalle ? JSON.parse(r.detalle) : null; } catch (_) { /* una fila dañada se muestra sin detalle */ }
          return {
            bitacora_id: r.bitacora_id, usuario_id: r.usuario_id, quien: r.usuario_nombre || 'Sistema',
            accion: r.accion, accion_texto: ACCIONES[r.accion] || r.accion, entidad: r.entidad, entidad_id: r.entidad_id,
            resumen: r.resumen, detalle, fecha: r.fecha,
          };
        }),
      });
    } catch (error) {
      console.error('Error al leer la bitácora:', error);
      res.status(500).json({ message: 'No se pudo leer la bitácora' });
    }
  });

  return router;
};
