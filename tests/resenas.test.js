'use strict';
// Reseñas: las lee cualquiera, solo opina quien ya recibió la prenda (pedido entregado), se actualiza en vez de duplicar
// y solo su autora (o el personal) la borra.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

describe('reseñas', () => {
  let srv; let admin; let cliente; let ana; let visitante; let prenda; let pedido;
  const opinar = (sesion, cuerpo) => sesion.post('/api/review', { producto_id: prenda, ...cuerpo });

  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    visitante = srv.nueva();
    ana = srv.nueva();
    assert.equal((await ana.post('/api/user', { nombre: 'Ana', apellido: 'Ruiz', correo_electronico: 'ana@prueba.test', contrasena: 'Clave-12345', acepta_politicas: true })).s, 201);
    assert.equal((await ana.post('/api/client', { nombre: 'Ana', apellido: 'Ruiz', telefono: '3001112233' })).s, 201);
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Reseñas de prueba' })).j.categoria_id;
    prenda = (await admin.post('/api/product', { nombre_producto: 'Prenda con reseñas', categoria_id: categoria, precio: 30000, stock_tallas: { M: 5 } })).j.producto_id;
    pedido = (await cliente.post('/api/order', { direccion_envio: 'Calle 1 # 2-3 Bogotá', clave: 'clave-resenas-prueba', detalles: [{ producto_id: prenda, cantidad: 1, talla: 'M' }] })).j;
  });
  after(() => srv && srv.detener());

  test('cualquiera las lee, sin sesión; al principio no hay ninguna', async () => {
    const r = await visitante.get(`/api/review/producto/${prenda}`);
    assert.equal(r.s, 200);
    assert.equal(r.j.total, 0);
  });

  test('un visitante no opina', async () => {
    assert.equal((await opinar(visitante, { calificacion: 5 })).s, 401);
  });

  test('con el pedido todavía pendiente, ni siquiera quien compró puede opinar', async () => {
    const puede = await cliente.get(`/api/review/puede/${prenda}`);
    assert.equal(puede.j.puede, false);
    assert.ok([400, 403].includes((await opinar(cliente, { calificacion: 5, comentario: 'x' })).s));
  });

  test('con el pedido entregado, quien compró puede y quien no compró, no', async () => {
    assert.equal((await admin.put(`/api/order/${pedido.orden_id}`, { estado: 'entregada' })).s, 200);
    assert.equal((await cliente.get(`/api/review/puede/${prenda}`)).j.puede, true);
    assert.equal((await ana.get(`/api/review/puede/${prenda}`)).j.puede, false);
    assert.equal((await opinar(ana, { calificacion: 5 })).s, 403);
  });

  test('la calificación debe estar entre 1 y 5', async () => {
    assert.equal((await opinar(cliente, { calificacion: 0 })).s, 400);
    assert.equal((await opinar(cliente, { calificacion: 6 })).s, 400);
  });

  describe('opinar, actualizar y borrar', () => {
    let resena;
    test('crea la reseña; opinar otra vez la actualiza en vez de duplicarla', async () => {
      const nueva = await opinar(cliente, { calificacion: 4, comentario: '<b>Muy linda</b>' });
      assert.equal(nueva.s, 201, nueva.texto);
      resena = nueva.j;
      const otra = await opinar(cliente, { calificacion: 5, comentario: 'Actualizada' });
      assert.equal(otra.s, 200, otra.texto);
      const lista = await visitante.get(`/api/review/producto/${prenda}`);
      assert.equal(lista.j.total, 1);
      assert.equal(lista.j.promedio, 5);
    });

    test('la lista pública no expone el correo de nadie', async () => {
      const lista = await visitante.get(`/api/review/producto/${prenda}`);
      assert.ok(!JSON.stringify(lista.j).includes('@'));
    });

    test('otra persona no borra la reseña; su autora sí', async () => {
      assert.equal((await ana.delete(`/api/review/${resena.resena_id}`)).s, 403);
      assert.equal((await cliente.delete(`/api/review/${resena.resena_id}`)).s, 200);
      assert.equal((await visitante.get(`/api/review/producto/${prenda}`)).j.total, 0);
    });
  });
});
