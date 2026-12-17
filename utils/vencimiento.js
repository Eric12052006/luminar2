// Pedidos sin pagar: un pedido hecho por el cliente aparta el stock, pero solo por un plazo.
// Si pasa el plazo y no se registró ningún pago, el pedido se cancela y las prendas vuelven al inventario.
const { Op } = require('sequelize');
const { devolverStock } = require('./variantes');
const { avisarPedido } = require('./avisosPedido');
const { registrar, mensajeEstado, SISTEMA } = require('./historial');

// Horas que tiene un cliente para pagar (PLAZO_PAGO_HORAS en .env; 0 desactiva el vencimiento).
function plazoHoras() {
  const n = Number(process.env.PLAZO_PAGO_HORAS);
  return Number.isFinite(n) && n >= 0 ? n : 48;
}

// Fecha límite de un pedido que se crea ahora, o null si el vencimiento está apagado.
function limiteDePago(desde = new Date()) {
  const horas = plazoHoras();
  return horas > 0 ? new Date(desde.getTime() + horas * 3600e3) : null;
}

// Cancela los pedidos pendientes cuyo plazo se cumplió y que no tienen un pago completado (el pago "Por confirmar"
// que crea el carrito no cuenta: lo confirma el personal). Sus pagos pendientes pasan a fallidos. Devuelve cuántos canceló.
async function vencerPedidos(models) {
  const { Order, Payment, sequelize } = models;
  const vencidos = await Order.findAll({ where: { estado: 'pendiente', vence_en: { [Op.lt]: new Date() } } });
  let cancelados = 0;
  for (const orden of vencidos) {
    const transaction = await sequelize.transaction();
    try {
      // Se vuelve a leer dentro de la transacción: pudo cambiar o recibir un pago mientras se hacía la lista.
      const actual = await Order.findByPk(orden.orden_id, { transaction });
      const conPago = await Payment.count({ where: { orden_id: orden.orden_id, estado_pago: 'completado' }, transaction });
      if (!actual || actual.estado !== 'pendiente' || conPago) { await transaction.rollback(); continue; }
      await devolverStock(models, orden.orden_id, transaction, { actor: SISTEMA, motivo: 'Pedido vencido sin pago' });
      await Payment.update({ estado_pago: 'fallido' }, { where: { orden_id: orden.orden_id, estado_pago: 'pendiente' }, transaction });
      const aviso = 'Cancelado automáticamente: no se registró el pago a tiempo.';
      await actual.update({ estado: 'cancelada', vence_en: null, notas: [actual.notas, aviso].filter(Boolean).join(' · ').slice(0, 500) }, { transaction });
      await registrar(models, { orden_id: orden.orden_id, tipo: 'estado', mensaje: mensajeEstado('pendiente', 'cancelada'), estado: 'cancelada', estado_anterior: 'pendiente', detalle: 'No se registró el pago a tiempo' }, SISTEMA, transaction);
      await transaction.commit();
      cancelados++;
      avisarPedido(models, orden.orden_id, 'vencido');
    } catch (error) {
      await transaction.rollback();
      console.error('No se pudo vencer el pedido', orden.orden_id, error.message);
    }
  }
  return cancelados;
}

// Revisa al arrancar y cada diez minutos. El temporizador no impide que el servidor se apague.
function vigilarPedidos(models) {
  const revisar = () => vencerPedidos(models)
    .then((n) => { if (n) console.log(`Pedidos vencidos y cancelados: ${n}`); })
    .catch((error) => console.error('Error al vencer pedidos:', error.message));
  revisar();
  const reloj = setInterval(revisar, 10 * 60 * 1000);
  reloj.unref();
  return reloj;
}

module.exports = { plazoHoras, limiteDePago, vencerPedidos, vigilarPedidos };
