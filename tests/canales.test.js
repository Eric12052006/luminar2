'use strict';
// Canal de venta (web, tienda, WhatsApp, Instagram, teléfono, otro) y método de pago: el personal los elige al registrar una
// venta y los reportes los cuentan. Los pedidos hechos por clientes son siempre del canal web.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');

const formulario = (campos) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  return f;
};

describe('canal de venta', () => {
  let srv; let admin; let vendedor; let cliente; let producto; let clienteId;
  let n = 0;
  const venta = (sesion, extra = {}) => {
    n += 1;
    return sesion.post('/api/order', { cliente_id: clienteId, detalles: [{ producto_id: producto, cantidad: 1 }], clave: `clave-canal-${n}-prueba`, ...extra });
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Canales de prueba' })).j.categoria_id;
    const p = await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda de canales', precio: '20000', categoria_id: String(categoria), color: 'Negro', estado: 'activo', stock_tallas: { M: 100 } }));
    producto = p.j.producto_id;
    clienteId = (await admin.get('/api/client')).j.find((c) => c.nombre === 'Camila').cliente_id;
  });
  after(() => srv && srv.detener());

  test('un pedido hecho por el cliente es siempre del canal web, diga lo que diga el formulario', async () => {
    n += 1;
    const r = await cliente.post('/api/order', { detalles: [{ producto_id: producto, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-canal-${n}-cliente`, canal: 'whatsapp' });
    assert.equal(r.s, 201, r.texto);
    assert.equal(r.j.canal, 'web');
  });

  test('una venta del personal sin canal queda como de tienda; con canal, el elegido', async () => {
    const sin = await venta(vendedor);
    assert.equal(sin.s, 201, sin.texto);
    assert.equal(sin.j.canal, 'tienda');
    for (const canal of ['whatsapp', 'instagram', 'telefono', 'otro', 'tienda']) {
      const r = await venta(vendedor, { canal });
      assert.equal(r.s, 201, `${canal}: ${r.texto}`);
      assert.equal(r.j.canal, canal);
    }
  });

  test('un canal que no existe, o el canal web, se rechazan y no se crea la venta', async () => {
    const antes = (await admin.get('/api/order')).j.length;
    for (const canal of ['facebook', 'web', '', 'TIENDA', 123, ['tienda']]) {
      const r = await venta(vendedor, { canal });
      assert.equal(r.s, 400, `${JSON.stringify(canal)} -> ${r.s} ${r.texto}`);
      assert.match(r.j.message, /canal/i);
    }
    assert.equal((await admin.get('/api/order')).j.length, antes);
  });

  test('el canal se ve en las listas y se puede corregir, dejando constancia en el historial', async () => {
    const creada = await venta(vendedor, { canal: 'tienda' });
    const id = creada.j.orden_id;
    assert.equal((await admin.get(`/api/order/${id}`)).j.canal, 'tienda');
    assert.equal((await admin.get('/api/order')).j.find((o) => o.orden_id === id).canal, 'tienda');
    const cambio = await vendedor.put(`/api/order/${id}`, { canal: 'whatsapp' });
    assert.equal(cambio.s, 200, cambio.texto);
    assert.equal(cambio.j.canal, 'whatsapp');
    assert.equal((await vendedor.put(`/api/order/${id}`, { canal: 'whatsapp' })).s, 200, 'mismo canal: no es un cambio');
    assert.equal((await vendedor.put(`/api/order/${id}`, { canal: 'web' })).s, 400);
    assert.equal((await vendedor.put(`/api/order/${id}`, { canal: 'inventado' })).s, 400);
    const eventos = (await admin.get(`/api/order/${id}/historial`)).j;
    assert.deepEqual(eventos.map((e) => e.tipo), ['creado', 'edicion']);
    assert.match(eventos[1].mensaje, /canal.*WhatsApp/i);
  });

  test('un pedido hecho en la web no cambia de canal: el personal no puede reasignarlo', async () => {
    n += 1;
    const web = await cliente.post('/api/order', { detalles: [{ producto_id: producto, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-canal-${n}-web` });
    const r = await vendedor.put(`/api/order/${web.j.orden_id}`, { canal: 'tienda' });
    assert.equal(r.s, 400);
    assert.match(r.j.message, /web/i);
    assert.equal((await admin.get(`/api/order/${web.j.orden_id}`)).j.canal, 'web');
    const eventos = (await admin.get(`/api/order/${web.j.orden_id}/historial`)).j;
    assert.deepEqual(eventos.map((e) => e.tipo), ['creado'], 'un cambio rechazado no deja huella');
  });

  test('un cliente no puede cambiar el canal de su pedido', async () => {
    n += 1;
    const mio = await cliente.post('/api/order', { detalles: [{ producto_id: producto, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-canal-${n}-mio` });
    const r = await cliente.put(`/api/order/${mio.j.orden_id}`, { canal: 'tienda' });
    assert.equal(r.s, 403);
    assert.equal((await admin.get(`/api/order/${mio.j.orden_id}`)).j.canal, 'web');
  });
});

describe('método de pago', () => {
  let srv; let admin; let vendedor; let cliente; let producto; let clienteId;
  let n = 0;
  const pedido = async (sesion, extra = {}) => {
    n += 1;
    const r = await sesion.post('/api/order', { cliente_id: clienteId, detalles: [{ producto_id: producto, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-pago-${n}-prueba`, ...extra });
    assert.equal(r.s, 201, r.texto);
    return r.j.orden_id;
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Pagos de prueba' })).j.categoria_id;
    const p = await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda de pagos', precio: '20000', categoria_id: String(categoria), color: 'Negro', estado: 'activo', stock_tallas: { M: 100 } }));
    producto = p.j.producto_id;
    clienteId = (await admin.get('/api/client')).j.find((c) => c.nombre === 'Camila').cliente_id;
  });
  after(() => srv && srv.detener());

  test('el personal puede usar los métodos de la tienda y se guardan con su nombre correcto', async () => {
    for (const [escrito, guardado] of [['Efectivo', 'Efectivo'], ['tarjeta', 'Tarjeta'], ['  TRANSFERENCIA ', 'Transferencia'], ['nequi', 'Nequi'], ['Daviplata', 'Daviplata'], ['contra entrega', 'Contra entrega'], ['Otro', 'Otro']]) {
      const id = await pedido(vendedor);
      const r = await vendedor.post('/api/payment', { orden_id: id, metodo_pago: escrito });
      assert.equal(r.s, 201, `${escrito}: ${r.texto}`);
      assert.equal(r.j.metodo_pago, guardado);
    }
  });

  test('un método que no existe, o vacío, se rechaza y no se crea el pago', async () => {
    const id = await pedido(vendedor);
    for (const metodo of ['Bitcoin', '', undefined, 123, 'Por confirmar']) {
      const r = await vendedor.post('/api/payment', { orden_id: id, metodo_pago: metodo });
      assert.equal(r.s, 400, `${JSON.stringify(metodo)} -> ${r.s} ${r.texto}`);
      assert.match(r.j.message, /método de pago/i);
    }
    const lista = (await admin.get('/api/payment')).j.filter((p) => p.orden_id === id);
    assert.equal(lista.length, 0);
  });

  test('el pago de un cliente siempre queda "Por confirmar", elija lo que elija', async () => {
    const id = await pedido(cliente);
    const r = await cliente.post('/api/payment', { orden_id: id, metodo_pago: 'Efectivo' });
    assert.equal(r.s, 201, r.texto);
    assert.equal(r.j.metodo_pago, 'Por confirmar');
    assert.equal(r.j.estado_pago, 'pendiente');
  });

  test('el personal confirma el pago y dice con qué método se pagó', async () => {
    const id = await pedido(cliente);
    const pago = (await cliente.post('/api/payment', { orden_id: id, metodo_pago: 'Por confirmar' })).j;
    const r = await vendedor.put(`/api/payment/${pago.pago_id}`, { estado_pago: 'completado', metodo_pago: 'transferencia' });
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.metodo_pago, 'Transferencia');
    assert.equal(r.j.estado_pago, 'completado');
    assert.equal((await vendedor.put(`/api/payment/${pago.pago_id}`, { metodo_pago: 'Bitcoin' })).s, 400);
    assert.equal((await vendedor.put(`/api/payment/${pago.pago_id}`, { metodo_pago: 'Por confirmar' })).s, 400, 'no se vuelve a "por confirmar"');
    const eventos = (await admin.get(`/api/order/${id}/historial`)).j;
    assert.deepEqual(eventos.map((e) => e.tipo), ['creado', 'pago', 'pago']);
  });

  test('un cliente no puede confirmar su propio pago', async () => {
    const id = await pedido(cliente);
    const pago = (await cliente.post('/api/payment', { orden_id: id })).j;
    assert.equal((await cliente.put(`/api/payment/${pago.pago_id}`, { estado_pago: 'completado', metodo_pago: 'Efectivo' })).s, 403);
  });
});

describe('pedidos de antes de los canales', () => {
  let srv; let admin;
  before(async () => {
    srv = await crearServidor({
      admin: false,
      preparar: async (archivo) => {
        const db = abrir(archivo);
        await db.ejecutar(fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema-original.sql'), 'utf8'));
        await db.cerrar();
      },
    });
    admin = await srv.entrar({ correo: 'admin@viejo.test', clave: 'Clave-12345' });
  });
  after(() => srv && srv.detener());

  test('quedan sin canal (no se inventa) y todo sigue funcionando', async () => {
    const ordenes = (await admin.get('/api/order')).j;
    assert.equal(ordenes.length, 2);
    assert.ok(ordenes.every((o) => o.canal === null));
    const r = await admin.put(`/api/order/${ordenes[0].orden_id}`, { notas: 'revisado' });
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.canal, null);
  });
});

describe('listas del panel', () => {
  test('los canales y métodos que ofrece la pantalla son los mismos que acepta el servidor', () => {
    const { CANALES, CANALES_DEL_PERSONAL, METODOS } = require('../utils/canales');
    const shell = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'shell.js'), 'utf8');
    // Cada lista está declarada en una sola línea de shell.js: se lee ese literal y se compara con el del servidor.
    const enPantalla = (nombre) => {
      const m = new RegExp(`const ${nombre} = (.+);`).exec(shell);
      assert.ok(m, `no encuentro ${nombre} en public/js/shell.js`);
      return new Function(`return ${m[1]}`)();
    };
    assert.deepEqual(enPantalla('CANALES'), CANALES);
    assert.deepEqual(enPantalla('CANALES_DEL_PERSONAL'), CANALES_DEL_PERSONAL);
    assert.deepEqual(enPantalla('METODOS_PAGO'), METODOS);
  });
});
