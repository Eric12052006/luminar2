'use strict';
// El servidor puede estar en cualquier zona (Railway usa UTC): lo que escribe sobre fechas (el plazo para pagar en el correo
// de un pedido) y los días con los que filtra son siempre los de Colombia. Aquí el servidor corre con el reloj en Tokio.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');
const { formatear, diaLocal } = require('../utils/fechas');

const formulario = (campos) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  return f;
};

describe('el servidor con el reloj del equipo en Tokio', () => {
  let srv; let admin; let cliente; let producto;

  before(async () => {
    srv = await crearServidor({ demo: true, env: { TZ: 'Asia/Tokyo' } });
    ({ admin, cliente } = await srv.cuentas());
    const categoria = (await admin.get('/api/category')).j[0].categoria_id;
    const creada = await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda de la hora', precio: '40000', categoria_id: String(categoria), color: 'Rojo', estado: 'activo', stock_tallas: { M: 10 } }));
    assert.equal(creada.s, 201, creada.texto);
    producto = creada.j.producto_id;
  });
  after(() => srv && srv.detener());

  test('el correo del pedido dice hasta cuándo pagar en la hora de Colombia', async () => {
    const r = await cliente.post('/api/order', { detalles: [{ producto_id: producto, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: 'clave-de-prueba-hora-1' });
    assert.equal(r.s, 201, r.texto);
    const pedido = (await cliente.get(`/api/order/${r.j.orden_id}`)).j;
    assert.ok(pedido.vence_en, 'un pedido de la web pendiente tiene plazo');

    const esperado = formatear(pedido.vence_en, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
    const [, correo] = await srv.esperarSalida(new RegExp(`\\[CORREO\\] a cli1@prueba\\.test \\| Recibimos tu pedido[^|]*\\| (.*)`));
    assert.ok(correo.includes(`Tienes hasta el ${esperado} (hora de Colombia)`), `el correo dice otra hora: ${correo.slice(0, 220)}`);

    // Si el servidor usara su propio reloj (Tokio, 14 horas adelante de Bogotá) el correo diría otra hora.
    const enTokio = formatear(pedido.vence_en, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }, 'Asia/Tokyo');
    assert.notEqual(enTokio, esperado, 'la prueba distingue la hora de Colombia de la de Tokio');
    assert.ok(!correo.includes(`Tienes hasta el ${enTokio}`), 'el correo no usa la hora del servidor');
  });

  test('los filtros por día de la bitácora usan el día de Colombia aunque el servidor esté en otro país', async () => {
    const hoy = diaLocal(new Date());
    const hoyEnTokio = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
    const todo = (await admin.get('/api/bitacora?limite=1')).j;
    assert.ok(todo.total > 0, 'la prueba necesita algo en la bitácora');
    // Entre las 7 p. m. y la medianoche en Bogotá, Tokio ya está en el día siguiente: en ese rato los dos días son distintos.
    const r = await admin.get(`/api/bitacora?desde=${hoy}&hasta=${hoy}&limite=1`);
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.total, todo.total, `todo ocurrió hoy (${hoy}) en la hora de Colombia, aunque en Tokio sea ${hoyEnTokio}`);
  });
});
