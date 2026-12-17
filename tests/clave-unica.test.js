'use strict';
// Clave de un solo uso al crear pedidos: si el mismo envío llega dos veces (doble clic, red lenta), se crea un único pedido.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { crearServidor } = require('./ayuda/servidor');

describe('clave de un solo uso en los pedidos', () => {
  let srv; let admin; let cliente; let otro; let prenda; let clienteMostrador;
  const stock = async () => (await srv.nueva().get(`/api/product/${prenda}`)).j.cantidad_stock;
  const cuerpo = (clave, cantidad = 1) => ({ direccion_envio: 'Calle 10 # 20-30 Bogotá', clave, detalles: [{ producto_id: prenda, cantidad, talla: 'S' }] });

  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    otro = srv.nueva();
    assert.equal((await otro.post('/api/user', { nombre: 'Ot', apellido: 'Ro', correo_electronico: 'otro@prueba.test', contrasena: 'Clave-12345', acepta_politicas: true })).s, 201);
    assert.equal((await otro.post('/api/client', { nombre: 'Ot', apellido: 'Ro' })).s, 201);
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Claves de prueba' })).j.categoria_id;
    prenda = (await admin.post('/api/product', { nombre_producto: 'Prenda de claves', categoria_id: categoria, precio: 10000, stock_tallas: { S: 40 } })).j.producto_id;
    clienteMostrador = (await admin.get('/api/client')).j[0].cliente_id;
  });
  after(() => srv && srv.detener());

  test('el mismo envío dos veces devuelve el mismo pedido y descuenta el stock una sola vez', async () => {
    const antes = await stock();
    const k = randomUUID();
    const a = await cliente.post('/api/order', cuerpo(k));
    assert.equal(a.s, 201, a.texto);
    const b = await cliente.post('/api/order', cuerpo(k));
    assert.equal(b.s, 200, b.texto);
    assert.equal(b.j.orden_id, a.j.orden_id);
    assert.equal(await stock(), antes - 1);
    assert.equal((await cliente.get('/api/order')).j.filter((o) => o.orden_id === a.j.orden_id).length, 1);
  });

  test('cinco envíos al mismo tiempo crean un solo pedido, sin errores de servidor', async () => {
    const antes = await stock();
    const k = randomUUID();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => cliente.post('/api/order', cuerpo(k, 2))));
    assert.ok(rs.every((r) => r.s < 500), JSON.stringify(rs.map((r) => r.s)));
    assert.equal(new Set(rs.filter((r) => r.s < 300).map((r) => r.j.orden_id)).size, 1, JSON.stringify(rs.map((r) => r.s)));
    assert.equal(await stock(), antes - 2);
  });

  test('otra clave es otro pedido', async () => {
    const a = await cliente.post('/api/order', cuerpo(randomUUID()));
    const b = await cliente.post('/api/order', cuerpo(randomUUID()));
    assert.equal(a.s, 201, a.texto);
    assert.equal(b.s, 201, b.texto);
    assert.notEqual(a.j.orden_id, b.j.orden_id);
  });

  test('una clave rechazada por falta de stock no queda gastada: sirve para reintentar', async () => {
    const k = randomUUID();
    assert.equal((await cliente.post('/api/order', cuerpo(k, 999))).s, 400);
    const r = await cliente.post('/api/order', cuerpo(k, 1));
    assert.equal(r.s, 201, r.texto);
  });

  test('una clave demasiado larga o que no es texto se rechaza', async () => {
    assert.equal((await cliente.post('/api/order', cuerpo('x'.repeat(100)))).s, 400);
    assert.equal((await cliente.post('/api/order', cuerpo({ a: 1 }))).s, 400);
  });

  test('la clave de otra persona no devuelve su pedido ni crea uno nuevo', async () => {
    const k = randomUUID();
    const mio = await cliente.post('/api/order', cuerpo(k));
    assert.equal(mio.s, 201, mio.texto);
    const ajeno = await otro.post('/api/order', cuerpo(k));
    assert.equal(ajeno.s, 409, ajeno.texto);
    assert.ok(!ajeno.j || ajeno.j.orden_id !== mio.j.orden_id);
  });

  test('en una venta del personal también: repetirla devuelve el mismo pedido', async () => {
    const k = randomUUID();
    const m1 = await admin.post('/api/order', { ...cuerpo(k), cliente_id: clienteMostrador });
    const m2 = await admin.post('/api/order', { ...cuerpo(k), cliente_id: clienteMostrador });
    assert.equal(m1.s, 201, m1.texto);
    assert.equal(m2.s, 200, m2.texto);
    assert.equal(m1.j.orden_id, m2.j.orden_id);
  });
});
