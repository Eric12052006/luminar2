// Correos de un pedido: el cliente recibe uno al crear el pedido y cada vez que el personal cambia su estado;
// la tienda recibe un aviso de cada pedido nuevo hecho por un cliente (si CORREO_TIENDA está configurado).
const config = require('../config');
const { enviarCorreo, escapar, baseUrl } = require('./envios');

const pesos = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number(n) || 0);

const TEXTOS = {
  creado: { asunto: 'Recibimos tu pedido', frase: 'Recibimos tu pedido. Lo apartamos para ti; la tienda confirmará tu pago y te avisará.' },
  confirmada: { asunto: 'Confirmamos tu pedido', frase: 'Confirmamos tu pedido y ya lo estamos preparando.' },
  'en proceso': { asunto: 'Estamos preparando tu pedido', frase: 'Estamos preparando tu pedido.' },
  enviada: { asunto: 'Tu pedido va en camino', frase: 'Tu pedido ya salió y va en camino.' },
  entregada: { asunto: 'Entregamos tu pedido', frase: 'Tu pedido fue entregado. ¡Gracias por comprar en Luminar! Si te gustó, cuéntanos con una reseña.' },
  cancelada: { asunto: 'Cancelamos tu pedido', frase: 'Tu pedido fue cancelado y las prendas volvieron al inventario.' },
  vencido: { asunto: 'Cancelamos tu pedido por falta de pago', frase: 'Cancelamos tu pedido porque no recibimos el pago a tiempo. Las prendas volvieron al inventario; puedes volver a pedirlas cuando quieras.' },
};

async function cargar(models, ordenId) {
  return models.Order.findByPk(ordenId, {
    include: [
      { model: models.Client, attributes: ['nombre', 'apellido', 'correo_electronico'] },
      { model: models.OrderDetail, as: 'Detalles', include: [{ model: models.Product, as: 'Producto', attributes: ['nombre_producto'] }] },
    ],
  });
}

function detalle(orden) {
  const filas = (orden.Detalles || []).map((d) => {
    const opciones = [d.talla && `talla ${d.talla}`, d.color].filter(Boolean).join(', ');
    return { html: `<li>${d.cantidad} × ${escapar(d.Producto ? d.Producto.nombre_producto : 'Prenda')}${opciones ? ` (${escapar(opciones)})` : ''}</li>`,
      texto: `${d.cantidad} x ${d.Producto ? d.Producto.nombre_producto : 'Prenda'}${opciones ? ` (${opciones})` : ''}` };
  });
  return { html: `<ul>${filas.map((f) => f.html).join('')}</ul>`, texto: filas.map((f) => f.texto).join('; ') };
}

// motivo: 'creado', un estado del pedido o 'vencido'. Nunca lanza errores.
async function avisarPedido(models, ordenId, motivo) {
  try {
    const orden = await cargar(models, ordenId);
    const mensaje = TEXTOS[motivo];
    if (!orden || !mensaje) return;
    const cliente = orden.Client;
    const nombre = cliente ? cliente.nombre : '';
    const { html, texto } = detalle(orden);
    const plazo = motivo === 'creado' && orden.vence_en
      ? ` Tienes hasta el ${new Date(orden.vence_en).toLocaleString('es-CO', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' })} (hora de Colombia) para pagar; después se cancela solo.` : '';
    if (cliente && cliente.correo_electronico) {
      await enviarCorreo({
        para: cliente.correo_electronico,
        asunto: `${mensaje.asunto} ${orden.codigo_orden}`,
        texto: `${mensaje.frase}${plazo} Pedido ${orden.codigo_orden}: ${texto}. Total ${pesos(orden.total)}.`,
        html: `<p>Hola ${escapar(nombre)},</p><p>${escapar(mensaje.frase)}${escapar(plazo)}</p>
               <p><strong>Pedido ${escapar(orden.codigo_orden)}</strong></p>${html}
               <p>Total: <strong>${pesos(orden.total)}</strong></p>
               <p><a href="${baseUrl()}/ordersCliente">Ver mis pedidos</a></p>`,
      });
    }
    // Aviso a la tienda: solo de los pedidos que hace un cliente por la tienda en línea.
    if (motivo === 'creado' && !orden.usuario_id && config.CORREO_TIENDA) {
      await enviarCorreo({
        para: config.CORREO_TIENDA,
        asunto: `Pedido nuevo ${orden.codigo_orden}`,
        texto: `${nombre} ${cliente ? cliente.apellido : ''} hizo el pedido ${orden.codigo_orden}: ${texto}. Total ${pesos(orden.total)}. Envío a: ${orden.direccion_envio}.`,
        html: `<p>Pedido nuevo de ${escapar(nombre)} ${escapar(cliente ? cliente.apellido : '')}: <strong>${escapar(orden.codigo_orden)}</strong></p>${html}
               <p>Total: <strong>${pesos(orden.total)}</strong><br>Envío a: ${escapar(orden.direccion_envio)}</p>
               <p><a href="${baseUrl()}/panel/ventas">Abrir Ventas</a></p>`,
      });
    }
  } catch (error) {
    console.error('No se pudo avisar del pedido', ordenId, error.message);
  }
}

module.exports = { avisarPedido };
