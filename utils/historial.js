// Historial de cada pedido: cada cambio queda anotado dentro de la misma transacción que lo causa.
// El cliente ve la línea de tiempo de sus pedidos ("La tienda"); el personal ve quién fue.

const SISTEMA = { origen: 'sistema', usuario_id: null, responsable: null };

// Quién hace la petición: un cliente, alguien del personal o (sin sesión) el propio sistema.
function actorDe(req) {
  const u = req && req.usuario;
  if (!u) return SISTEMA;
  return { origen: u.rol_id === 1 ? 'cliente' : 'personal', usuario_id: u.usuario_id, responsable: (u.nombre || u.correo || '').slice(0, 120) || null };
}

const pesos = (n) => `$${Number(n || 0).toLocaleString('es-CO')}`;

// Anota un evento. Se llama dentro de la transacción del cambio: si el cambio se deshace, el evento también.
async function registrar(models, { orden_id, tipo, mensaje, estado = null, estado_anterior = null, detalle = null }, actor, transaction) {
  const a = actor || SISTEMA;
  return models.HistorialPedido.create({
    orden_id, tipo, mensaje: String(mensaje).slice(0, 200), estado, estado_anterior, origen: a.origen, usuario_id: a.usuario_id, responsable: a.responsable,
    detalle: detalle ? String(detalle).slice(0, 300) : null, fecha: new Date(),
  }, { transaction });
}

const mensajeEstado = (anterior, nuevo) => `Pasó de «${anterior}» a «${nuevo}»`;
const mensajeCreado = (actor) => (actor && actor.origen === 'personal' ? 'Venta registrada' : 'Pedido realizado');

// Quién aparece como autor: al cliente le decimos "Tú" / "La tienda"; al personal, el nombre.
function quienDe(e, paraCliente) {
  if (e.origen === 'sistema') return 'Automático';
  if (paraCliente) return e.origen === 'cliente' ? 'Tú' : 'La tienda';
  if (e.origen === 'cliente') return `${e.responsable || 'Cliente'} (cliente)`;
  return e.responsable || 'Personal';
}

// La línea de tiempo de un pedido, de la más antigua a la más reciente. Un pedido anterior al historial no tiene
// eventos: se muestra solo cuándo se hizo, sin inventar quién ni qué pasó después.
async function listar(models, orden, { paraCliente }) {
  const filas = await models.HistorialPedido.findAll({ where: { orden_id: orden.orden_id }, order: [['fecha', 'ASC'], ['historial_id', 'ASC']] });
  const eventos = filas.map((f) => {
    const e = f.get({ plain: true });
    return {
      historial_id: e.historial_id, tipo: e.tipo, estado: e.estado, estado_anterior: e.estado_anterior, origen: e.origen,
      detalle: e.detalle, mensaje: e.mensaje, fecha: e.fecha, quien: quienDe(e, paraCliente),
    };
  });
  if (!eventos.some((e) => e.tipo === 'creado')) {
    eventos.unshift({ historial_id: null, tipo: 'creado', estado: null, estado_anterior: null, origen: null, detalle: null, mensaje: 'Pedido realizado', fecha: orden.fecha_orden, quien: null });
  }
  return eventos;
}

module.exports = { actorDe, registrar, listar, pesos, mensajeEstado, mensajeCreado, SISTEMA };
