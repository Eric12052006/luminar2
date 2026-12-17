'use strict';
// Historial de cada pedido: quién hizo qué y cuándo (creación, cambios de estado, ediciones, pagos y cancelación automática).
// El cliente ve la línea de tiempo de sus pedidos sin los nombres del personal; el personal ve quién fue.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor, CUENTAS } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');

const formulario = (campos) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  return f;
};
const sqliteFecha = (date) => date.toISOString().replace('T', ' ').replace('Z', ' +00:00');

describe('historial de un pedido', () => {
  let srv; let admin; let vendedor; let cliente; let otraClienta; let producto;
  let secuencia = 0;

  const comprar = async (sesion = cliente) => {
    secuencia += 1;
    const r = await sesion.post('/api/order', {
      detalles: [{ producto_id: producto, cantidad: 1 }],
      direccion_envio: 'Calle 1 # 2-3, Bogotá',
      clave: `clave-de-prueba-${secuencia}-historial`,
    });
    assert.equal(r.s, 201, r.texto);
    return r.j;
  };
  const historial = (sesion, id) => sesion.get(`/api/order/${id}/historial`);

  before(async () => {
    srv = await crearServidor({ demo: true });
    ({ admin, vendedor, cliente } = await srv.cuentas());
    const categoria = (await admin.get('/api/category')).j[0].categoria_id;
    const creada = await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda del historial', precio: '40000', categoria_id: String(categoria), color: 'Rojo', estado: 'activo', stock_tallas: { M: 40 } }));
    assert.equal(creada.s, 201, creada.texto);
    producto = creada.j.producto_id;
    otraClienta = srv.nueva();
    const r = await otraClienta.post('/api/user', { nombre: 'Otra', apellido: 'Clienta', correo_electronico: 'otra@prueba.test', contrasena: 'Clave-12345', telefono: '3004445566', direccion: 'Calle 9 # 8-7, Bogotá', acepta_politicas: true });
    assert.equal(r.s, 201, r.texto);
    assert.equal((await otraClienta.entrar({ correo: 'otra@prueba.test', clave: 'Clave-12345' })).s, 200);
  });
  after(() => srv && srv.detener());

  test('el pedido del cliente empieza con "Pedido realizado" y el cliente lo ve como suyo', async () => {
    const orden = await comprar();
    const r = await historial(cliente, orden.orden_id);
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.length, 1);
    const [e] = r.j;
    assert.equal(e.tipo, 'creado');
    assert.equal(e.estado, 'pendiente');
    assert.equal(e.origen, 'cliente');
    assert.equal(e.quien, 'Tú');
    assert.equal(e.mensaje, 'Pedido realizado');
    assert.ok(!Number.isNaN(Date.parse(e.fecha)));
  });

  test('cada cambio de estado queda anotado, en orden, y el cliente no ve el nombre del personal', async () => {
    const orden = await comprar();
    for (const estado of ['confirmada', 'en proceso', 'enviada']) {
      const r = await vendedor.put(`/api/order/${orden.orden_id}`, { estado });
      assert.equal(r.s, 200, r.texto);
    }
    const personal = (await historial(admin, orden.orden_id)).j;
    assert.deepEqual(personal.map((e) => [e.tipo, e.estado_anterior, e.estado]), [
      ['creado', null, 'pendiente'], ['estado', 'pendiente', 'confirmada'], ['estado', 'confirmada', 'en proceso'], ['estado', 'en proceso', 'enviada'],
    ]);
    assert.equal(personal[0].quien, 'Camila Cliente (cliente)');
    assert.equal(personal[1].quien, 'Vendedora Prueba');
    assert.equal(personal[1].origen, 'personal');
    assert.equal(personal[1].mensaje, 'Pasó de «pendiente» a «confirmada»');
    const fechas = personal.map((e) => Date.parse(e.fecha));
    assert.deepEqual([...fechas].sort((a, b) => a - b), fechas, 'van de la más antigua a la más reciente');

    const mio = await historial(cliente, orden.orden_id);
    assert.equal(mio.s, 200);
    assert.equal(mio.j.length, 4);
    assert.equal(mio.j[1].quien, 'La tienda');
    assert.ok(!/Vendedora|vend@prueba|usuario_id|responsable/.test(mio.texto), 'el cliente no debe recibir datos del personal');
  });

  test('editar la nota o la dirección deja constancia solo si de verdad cambió', async () => {
    const id = (await comprar()).orden_id;
    assert.equal((await vendedor.put(`/api/order/${id}`, { notas: 'Regalo, envolver' })).s, 200);
    assert.equal((await vendedor.put(`/api/order/${id}`, { notas: 'Regalo, envolver' })).s, 200);
    assert.equal((await vendedor.put(`/api/order/${id}`, { direccion_envio: 'Carrera 7 # 10-20, Bogotá' })).s, 200);
    assert.equal((await vendedor.put(`/api/order/${id}`, { estado: 'pendiente' })).s, 200, 'mismo estado: no es un cambio');
    const eventos = (await historial(admin, id)).j;
    assert.deepEqual(eventos.map((e) => e.tipo), ['creado', 'edicion', 'edicion']);
    assert.match(eventos[1].mensaje, /nota/i);
    assert.match(eventos[2].mensaje, /dirección/i);
    assert.ok(!/envolver|Carrera 7/.test(JSON.stringify(eventos)), 'el texto escrito no se copia al historial');
  });

  test('los pagos aparecen en el historial', async () => {
    const id = (await comprar()).orden_id;
    const pago = await cliente.post('/api/payment', { orden_id: id, metodo_pago: 'Por confirmar' });
    assert.equal(pago.s, 201, pago.texto);
    const confirmado = await vendedor.put(`/api/payment/${pago.j.pago_id}`, { estado_pago: 'completado', metodo_pago: 'Transferencia' });
    assert.equal(confirmado.s, 200, confirmado.texto);
    const eventos = (await historial(cliente, id)).j;
    assert.deepEqual(eventos.map((e) => e.tipo), ['creado', 'pago', 'pago']);
    assert.match(eventos[1].mensaje, /Pago registrado/);
    assert.match(eventos[1].detalle, /Por confirmar/);
    assert.match(eventos[1].detalle, /\$\s?40\.000/);
    assert.match(eventos[2].mensaje, /«pendiente».*«completado»/);
    assert.match(eventos[2].detalle, /Transferencia/);
  });

  test('una venta de mostrador registrada por el personal queda como del personal', async () => {
    const clienteId = (await admin.get('/api/client')).j.find((c) => c.correo_electronico === CUENTAS.cliente.correo).cliente_id;
    const r = await vendedor.post('/api/order', { cliente_id: clienteId, detalles: [{ producto_id: producto, cantidad: 1 }], estado: 'entregada' });
    assert.equal(r.s, 201, r.texto);
    const [e] = (await historial(admin, r.j.orden_id)).j;
    assert.equal(e.tipo, 'creado');
    assert.equal(e.estado, 'entregada');
    assert.equal(e.origen, 'personal');
    assert.equal(e.quien, 'Vendedora Prueba');
    assert.equal(e.mensaje, 'Venta registrada');
  });

  test('quién puede consultarlo: solo el dueño del pedido y el personal con permiso de ventas', async () => {
    const id = (await comprar()).orden_id;
    assert.equal((await srv.nueva().get(`/api/order/${id}/historial`)).s, 401);
    assert.equal((await historial(otraClienta, id)).s, 403, 'otra clienta no ve pedidos ajenos');
    // Personal sin permisos de ventas ni de reportes
    const sinVentas = await admin.post('/api/user', { nombre: 'Solo', apellido: 'Inventario', correo_electronico: 'inventario@prueba.test', contrasena: 'Clave-12345', rol_id: 2, permisos: ['productos.editar'] });
    assert.equal(sinVentas.s, 201, sinVentas.texto);
    const s = await srv.entrar({ correo: 'inventario@prueba.test', clave: 'Clave-12345' });
    assert.equal((await historial(s, id)).s, 403);
    assert.equal((await historial(vendedor, id)).s, 200);
    assert.equal((await historial(admin, 999999)).s, 404);
    assert.equal((await historial(admin, 'abc')).s, 404);
  });

  test('no hay forma de escribir en el historial desde fuera', async () => {
    const id = (await comprar()).orden_id;
    for (const sesion of [admin, vendedor, cliente]) {
      for (const metodo of ['POST', 'PUT', 'DELETE']) {
        const r = await sesion.f(metodo, `/api/order/${id}/historial`, metodo === 'DELETE' ? undefined : { estado: 'entregada', mensaje: 'inventado' });
        assert.ok([404, 403, 400].includes(r.s), `${metodo} respondió ${r.s}`);
      }
    }
    assert.equal((await historial(admin, id)).j.length, 1);
  });

  test('eliminar el pedido borra también su historial', async () => {
    const id = (await comprar()).orden_id;
    await vendedor.put(`/api/order/${id}`, { estado: 'confirmada' });
    const db = abrir(srv.archivo);
    try {
      assert.equal((await db.todas('SELECT COUNT(*) AS n FROM HistorialPedidos WHERE orden_id = ?', [id]))[0].n, 2);
      assert.equal((await vendedor.delete(`/api/order/${id}`)).s, 200);
      assert.equal((await db.todas('SELECT COUNT(*) AS n FROM HistorialPedidos WHERE orden_id = ?', [id]))[0].n, 0);
    } finally { await db.cerrar(); }
  });
});

describe('cancelación automática por falta de pago', () => {
  let srv; let cliente; let admin; let id;
  before(async () => {
    srv = await crearServidor({ demo: true });
    ({ admin, cliente } = await srv.cuentas());
    const producto = (await admin.get('/api/product')).j.find((p) => p.estado === 'activo' && p.cantidad_stock > 2).producto_id;
    const r = await cliente.post('/api/order', { detalles: [{ producto_id: producto, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: 'clave-vencimiento-historial' });
    assert.equal(r.s, 201, r.texto);
    id = r.j.orden_id;
  });
  after(() => srv && srv.detener());

  test('queda anotada como hecha por el sistema, con el motivo', async () => {
    await srv.parar();
    const db = abrir(srv.archivo);
    await db.correr('UPDATE Ordenes SET vence_en = ? WHERE orden_id = ?', [sqliteFecha(new Date(Date.now() - 3600e3)), id]);
    await db.cerrar();
    await srv.reiniciar();
    await srv.esperarSalida(/Pedidos vencidos y cancelados: 1/);
    const r = await cliente.get(`/api/order/${id}/historial`);
    assert.equal(r.s, 200, r.texto);
    const eventos = r.j;
    assert.deepEqual(eventos.map((e) => [e.tipo, e.estado]), [['creado', 'pendiente'], ['estado', 'cancelada']]);
    const [, cancelado] = eventos;
    assert.equal(cancelado.origen, 'sistema');
    assert.equal(cancelado.quien, 'Automático');
    assert.match(cancelado.detalle, /pago a tiempo/);
  });
});

describe('pedidos de antes del historial', () => {
  let srv;
  before(async () => {
    srv = await crearServidor({
      admin: false,
      preparar: async (archivo) => {
        const db = abrir(archivo);
        await db.ejecutar(fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema-original.sql'), 'utf8'));
        await db.cerrar();
      },
    });
  });
  after(() => srv && srv.detener());

  test('muestran al menos cuándo se hicieron, sin inventar quién ni qué pasó', async () => {
    const admin = await srv.entrar({ correo: 'admin@viejo.test', clave: 'Clave-12345' });
    const orden = (await admin.get('/api/order')).j[0];
    const r = await admin.get(`/api/order/${orden.orden_id}/historial`);
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.length, 1);
    assert.equal(r.j[0].tipo, 'creado');
    assert.equal(r.j[0].mensaje, 'Pedido realizado');
    assert.equal(r.j[0].estado, null);
    assert.equal(r.j[0].quien, null);
    assert.equal(Date.parse(r.j[0].fecha), Date.parse(orden.fecha_orden));
  });
});
