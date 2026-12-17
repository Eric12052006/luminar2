'use strict';
// Carrito y lista de deseos: no pasan del stock, validan lo que llega (cantidad, talla, color, ids) y se pueden vaciar fila por fila.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

describe('carrito y lista de deseos', () => {
  let srv; let admin; let cliente; let clienteId; let categoria;
  let n = 0;
  const crearPrenda = async (extra) => {
    n += 1;
    const r = await admin.post('/api/product', { nombre_producto: `Prenda carrito ${n}`, categoria_id: categoria, precio: 40000, color: 'Rosa,Negro', estado: 'activo', ...extra });
    assert.equal(r.s, 201, r.texto);
    return r.j.producto_id;
  };
  const alCarrito = (producto_id, cantidad, extra = {}) => cliente.post('/api/cart/cart', { cliente_id: clienteId, producto_id, cantidad, ...extra });

  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    clienteId = cliente.perfil.cliente_id;
    categoria = (await admin.post('/api/category', { nombre_categoria: 'Carrito de prueba' })).j.categoria_id;
  });
  after(() => srv && srv.detener());

  describe('cantidades', () => {
    let id; let fila;
    before(async () => {
      id = await crearPrenda({ stock_tallas: { M: 5, L: 3 } });
      fila = (await alCarrito(id, 1, { talla: 'M', color: 'Rosa' })).j;
    });

    test('añadir lo mismo otra vez suma la cantidad en la misma fila y se detiene en el stock de la talla', async () => {
      const suma = await alCarrito(id, 2, { talla: 'M', color: 'Rosa' });
      assert.ok([200, 201].includes(suma.s), suma.texto);
      const filas = (await cliente.get(`/api/cart/cliente/${clienteId}`)).j.filter((f) => f.producto_id === id && f.talla === 'M' && f.color === 'Rosa');
      assert.equal(filas.length, 1);
      assert.equal(filas[0].cantidad, 3);
      assert.equal((await alCarrito(id, 999, { talla: 'M', color: 'Rosa' })).s, 400);
      assert.equal((await alCarrito(id, 0, { talla: 'M', color: 'Rosa' })).s, 400);
    });

    test('al editar la cantidad: más del stock, 0, negativos, texto, decimales y listas se rechazan; el stock exacto se acepta', async () => {
      const antes = (await cliente.put(`/api/cart/${fila.carrito_id}`, { cantidad: 5 }));
      assert.equal(antes.s, 200, 'exacto al stock de la talla');
      for (const cantidad of [6, 0, -3, 'abc', 1.5, [2]]) {
        const r = await cliente.put(`/api/cart/${fila.carrito_id}`, { cantidad });
        assert.equal(r.s, 400, `${JSON.stringify(cantidad)} -> ${r.texto}`);
      }
      assert.equal((await cliente.put(`/api/cart/${fila.carrito_id}`, { cantidad: 1 })).s, 200);
    });

    test('al cambiar talla o color solo valen los de la prenda', async () => {
      assert.equal((await cliente.put(`/api/cart/${fila.carrito_id}/talla`, { talla: 'ZZZ' })).s, 400);
      assert.equal((await cliente.put(`/api/cart/${fila.carrito_id}/talla`, { talla: 'L' })).s, 200);
      assert.equal((await cliente.put(`/api/cart/${fila.carrito_id}/color`, { color: 'Verde radiactivo' })).s, 400);
      assert.equal((await cliente.put(`/api/cart/${fila.carrito_id}/color`, { color: 'Negro' })).s, 200);
    });

    test('al añadir, la talla o el color inventados se rechazan y sin talla se usa la primera opción', async () => {
      assert.equal((await alCarrito(id, 1, { talla: 'ZZZ', color: 'Rosa' })).s, 400);
      assert.equal((await alCarrito(id, 1, { talla: 'M', color: 'Verde-fosforito' })).s, 400);
      const sin = await alCarrito(id, 1);
      assert.ok(sin.s < 300, sin.texto);
    });

    test('quitar una fila funciona una sola vez y el conteo responde', async () => {
      const otra = (await alCarrito(id, 1, { talla: 'L', color: 'Rosa' })).j;
      assert.equal((await cliente.delete(`/api/cart/${otra.carrito_id}`)).s, 200);
      assert.equal((await cliente.delete(`/api/cart/${otra.carrito_id}`)).s, 404);
      assert.equal((await cliente.get(`/api/cart/count/${clienteId}`)).s, 200);
    });
  });

  describe('datos que no son de verdad', () => {
    test('un producto_id que es un objeto se rechaza en el carrito y en la lista de deseos', async () => {
      assert.equal((await cliente.post('/api/cart/cart', { cliente_id: clienteId, producto_id: { a: 1 } })).s, 400);
      assert.equal((await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: { a: 1 } })).s, 400);
    });

    test('desear una prenda que no existe da 404 y una que existe se guarda', async () => {
      const id = await crearPrenda({ stock_tallas: { M: 2 } });
      assert.equal((await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: 99999 })).s, 404);
      assert.ok((await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: id })).s < 300);
    });
  });

  describe('de la lista de deseos al carrito', () => {
    test('lleva la talla y el color de la prenda', async () => {
      const id = await crearPrenda({ color: 'Negro,Beige', stock_tallas: { S: 4 } });
      await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: id });
      const w = await cliente.post('/api/wishlist/add-to-cart', { cliente_id: clienteId, producto_id: id });
      assert.ok(w.s < 300, w.texto);
      const fila = (await cliente.get(`/api/cart/cliente/${clienteId}`)).j.find((f) => f.producto_id === id);
      assert.equal(fila.talla, 'S');
      assert.equal(fila.color, 'Negro');
    });

    test('con el carrito ya al límite del stock, pasar de la lista de deseos se rechaza', async () => {
      const id = await crearPrenda({ stock_tallas: { M: 2 } });
      assert.equal((await alCarrito(id, 2, { talla: 'M', color: 'Rosa' })).s, 201);
      await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: id });
      const w = await cliente.post('/api/wishlist/add-to-cart', { cliente_id: clienteId, producto_id: id });
      assert.equal(w.s, 400, w.texto);
    });
  });
});
