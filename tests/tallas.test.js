'use strict';
// Stock por talla: cada talla de una prenda tiene sus propias unidades. El carrito, los pedidos, las cancelaciones, la lista de deseos
// y "volver a pedir" cuentan por talla, y el total de la prenda es siempre la suma de sus tallas.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

const stockDe = (prenda, talla) => ((prenda.Variantes || []).find((v) => v.talla === talla) || {}).stock;

describe('stock por talla', () => {
  let srv; let admin; let cliente; let clienteId; let categoria;
  let n = 0;
  const DIRECCION = 'Calle 1 # 2-3, Bogotá';
  const nombre = (base) => { n += 1; return `${base} ${n}`; };
  const crearPrenda = (extra) => admin.post('/api/product', { nombre_producto: nombre('Prenda'), categoria_id: categoria, precio: 50000, ...extra });
  const leer = async (id) => (await srv.nueva().get(`/api/product/${id}`)).j;
  const carrito = (id, cantidad, talla, color) => cliente.post('/api/cart/cart', { cliente_id: clienteId, producto_id: id, cantidad, talla, color });
  const pedir = (lineas, sesion = cliente) => {
    n += 1;
    return sesion.post('/api/order', { direccion_envio: DIRECCION, clave: `clave-tallas-${n}-prueba`, detalles: lineas.map(([producto_id, cantidad, talla, color]) => ({ producto_id, cantidad, talla, color })) });
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    clienteId = cliente.perfil.cliente_id;
    categoria = (await admin.post('/api/category', { nombre_categoria: 'Tallas de prueba' })).j.categoria_id;
  });
  after(() => srv && srv.detener());

  describe('crear y editar una prenda', () => {
    test('se crea con stock por talla; el total es la suma y la lista de tallas sale de las variantes', async () => {
      const r = await crearPrenda({ color: 'Negro,Beige', stock_tallas: { S: 2, M: 0, L: 5 } });
      assert.equal(r.s, 201, r.texto);
      const p = await leer(r.j.producto_id);
      assert.equal(p.Variantes.length, 3);
      assert.deepEqual([stockDe(p, 'S'), stockDe(p, 'M'), stockDe(p, 'L')], [2, 0, 5]);
      assert.equal(p.cantidad_stock, 7);
      assert.equal(p.talla, 'S,M,L');
    });

    test('se rechaza un stock negativo, decimal, que no sea un objeto o con una talla vacía', async () => {
      for (const stock_tallas of [{ S: -1 }, { S: 1.5 }, [1, 2], { '': 1, S: 1 }]) {
        const r = await crearPrenda({ precio: 1, stock_tallas });
        assert.equal(r.s, 400, `${JSON.stringify(stock_tallas)} -> ${r.texto}`);
      }
    });

    test('una prenda de talla única funciona igual: una variante con todo el stock, y el total se edita', async () => {
      const r = await crearPrenda({ precio: 20000, cantidad_stock: 4 });
      assert.equal(r.s, 201, r.texto);
      const p = await leer(r.j.producto_id);
      assert.equal(p.Variantes.length, 1);
      assert.equal(p.Variantes[0].stock, 4);
      assert.equal(p.cantidad_stock, 4);
      const c1 = await carrito(p.producto_id, 4);
      assert.equal(c1.s, 201, c1.texto);
      assert.equal((await carrito(p.producto_id, 1)).s, 400, 'una más ya pasa del stock');
      assert.equal((await admin.put(`/api/product/${p.producto_id}`, { cantidad_stock: 9 })).s, 200);
      assert.equal((await leer(p.producto_id)).cantidad_stock, 9);
    });

    test('con una lista de tallas y un total, el stock se reparte entre las tallas y suma el total', async () => {
      const r = await crearPrenda({ precio: 20000, talla: 'S,M', cantidad_stock: 5 });
      assert.equal(r.s, 201, r.texto);
      const p = await leer(r.j.producto_id);
      assert.equal(p.Variantes.length, 2);
      assert.equal(p.Variantes.reduce((suma, v) => suma + v.stock, 0), 5);
    });

    test('al editar: no se cambia solo el total si hay varias tallas; se agregan y quitan tallas; todo en cero la agota y reponer la reactiva', async () => {
      const id = (await crearPrenda({ color: 'Negro,Beige', stock_tallas: { S: 2, M: 0, L: 5 } })).j.producto_id;
      assert.equal((await admin.put(`/api/product/${id}`, { cantidad_stock: 10 })).s, 400);

      assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 0, M: 3, L: 5, XL: 1 } })).s, 200);
      let p = await leer(id);
      assert.deepEqual([stockDe(p, 'S'), stockDe(p, 'M'), stockDe(p, 'L'), stockDe(p, 'XL')], [0, 3, 5, 1]);
      assert.equal(p.talla, 'S,M,L,XL');
      assert.equal(p.cantidad_stock, 9);

      assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 0, M: 3, XL: 1 } })).s, 200);
      p = await leer(id);
      assert.equal(stockDe(p, 'L'), undefined);
      assert.equal(p.talla, 'S,M,XL');
      const sinTalla = await pedir([[id, 1, 'L', 'Negro']]);
      assert.equal(sinTalla.s, 400, 'una talla que ya no existe no se puede pedir');

      assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 0, M: 0, XL: 0 } })).s, 200);
      assert.equal((await leer(id)).estado, 'agotado');
      assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 1, M: 0, XL: 0 } })).s, 200);
      assert.equal((await leer(id)).estado, 'activo');
    });

    test('en el catálogo de ejemplo, las variantes de cada prenda suman su stock', async () => {
      const demo = await crearServidor({ demo: true });
      try {
        const todas = (await demo.nueva().get('/api/product')).j;
        assert.ok(todas.length > 0);
        const rotas = todas.filter((x) => !x.Variantes || !x.Variantes.length || x.Variantes.reduce((s, v) => s + v.stock, 0) !== x.cantidad_stock);
        assert.deepEqual(rotas.map((x) => x.producto_id), []);
      } finally { await demo.detener(); }
    });
  });

  describe('carrito', () => {
    let id;
    before(async () => { id = (await crearPrenda({ color: 'Negro,Beige', stock_tallas: { S: 2, M: 0, L: 5 } })).j.producto_id; });

    test('cada talla se limita por su propio stock, sin importar el color', async () => {
      assert.equal((await carrito(id, 1, 'M', 'Negro')).s, 400, 'M no tiene stock');
      const a = await carrito(id, 2, 'S', 'Negro');
      assert.equal(a.s, 201, a.texto);
      assert.equal((await carrito(id, 1, 'S', 'Negro')).s, 400, 'una más de S pasa del stock');
      assert.equal((await carrito(id, 1, 'S', 'Beige')).s, 400, 'S en otro color también cuenta');
      const b = await carrito(id, 4, 'L', 'Negro');
      assert.equal(b.s, 201, 'L tiene su propio stock aunque S esté lleno');
      assert.equal((await cliente.put(`/api/cart/${b.j.carrito_id}/talla`, { talla: 'M' })).s, 400, 'cambiar a una talla sin stock');
      assert.equal((await cliente.put(`/api/cart/${b.j.carrito_id}/talla`, { talla: 'S' })).s, 400, 'cambiar a una talla ya llena');
      assert.equal((await cliente.put(`/api/cart/${b.j.carrito_id}`, { cantidad: 6 })).s, 400, 'quedan 5 de L');
      assert.equal((await cliente.put(`/api/cart/${b.j.carrito_id}`, { cantidad: 5 })).s, 200);
    });
  });

  describe('pedidos', () => {
    let id; let pedido;
    before(async () => { id = (await crearPrenda({ color: 'Negro,Beige', stock_tallas: { S: 2, M: 0, L: 5 } })).j.producto_id; });

    test('se rechaza pedir más de lo que hay en una talla, una talla sin stock o una talla inventada', async () => {
      assert.equal((await pedir([[id, 3, 'S', 'Negro']])).s, 400);
      assert.equal((await pedir([[id, 1, 'M', 'Negro']])).s, 400);
      assert.equal((await pedir([[id, 1, 'XXL', 'Negro']])).s, 400);
      assert.equal(stockDe(await leer(id), 'S'), 2, 'nada se descontó');
    });

    test('descuenta solo la talla pedida, aunque las líneas vengan de colores distintos', async () => {
      pedido = await pedir([[id, 1, 'S', 'Negro'], [id, 1, 'S', 'Beige'], [id, 2, 'L', 'Negro']]);
      assert.equal(pedido.s, 201, pedido.texto);
      const p = await leer(id);
      assert.deepEqual([stockDe(p, 'S'), stockDe(p, 'M'), stockDe(p, 'L')], [0, 0, 3]);
      assert.equal(p.cantidad_stock, 3);
    });

    test('el stock no queda en negativo y un pedido con líneas que juntas pasan el stock falla entero', async () => {
      assert.equal((await pedir([[id, 1, 'S', 'Negro']])).s, 400);
      const juntas = await pedir([[id, 2, 'L', 'Negro'], [id, 2, 'L', 'Beige']]);
      assert.equal(juntas.s, 400, juntas.texto);
      assert.equal(stockDe(await leer(id), 'L'), 3, 'no se descontó nada');
    });

    test('cancelar el pedido devuelve cada talla a su sitio', async () => {
      assert.equal((await admin.put(`/api/order/${pedido.j.orden_id}`, { estado: 'cancelada' })).s, 200);
      const p = await leer(id);
      assert.deepEqual([stockDe(p, 'S'), stockDe(p, 'M'), stockDe(p, 'L')], [2, 0, 5]);
      assert.equal(p.cantidad_stock, 7);
    });
  });

  describe('lista de deseos y volver a pedir', () => {
    test('de la lista de deseos al carrito se toma la primera talla que tenga stock', async () => {
      const q = (await crearPrenda({ precio: 30000, color: 'Blanco', stock_tallas: { S: 0, M: 2 } })).j;
      await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: q.producto_id });
      const w = await cliente.post('/api/wishlist/add-to-cart', { cliente_id: clienteId, producto_id: q.producto_id });
      assert.equal(w.s, 200, w.texto);
      const fila = (await cliente.get(`/api/cart/cliente/${clienteId}`)).j.find((x) => x.producto_id === q.producto_id);
      assert.equal(fila.talla, 'M');
    });

    test('volver a pedir respeta la talla: si ya no hay stock de ella, no la agrega y avisa', async () => {
      const q = (await crearPrenda({ precio: 30000, color: 'Blanco', stock_tallas: { M: 2 } })).j;
      const o = await pedir([[q.producto_id, 2, 'M', 'Blanco']]);
      assert.equal(o.s, 201, o.texto);
      const r = await cliente.post(`/api/order/${o.j.orden_id}/reorder`);
      assert.equal(r.s, 200, r.texto);
      assert.equal(r.j.sinStock.length, 1);
    });
  });
});
