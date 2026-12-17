'use strict';
// Pedidos y pagos: qué se acepta al crearlos, cómo cambian de estado, qué guardan (talla, color, precio real), cómo se pagan
// y qué no se puede borrar mientras esté en uso.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

const DIRECCION = 'Calle 1 # 2-3 Bogotá';

describe('pedidos y pagos', () => {
  let srv; let admin; let cliente; let clienteId; let categoria; let prenda; let precio;
  let n = 0;
  const clave = () => { n += 1; return `clave-pedidos-${n}-prueba`; };
  const lineas = (extra = {}) => [{ producto_id: prenda, cantidad: 1, talla: 'M', color: 'Rosa', ...extra }];
  const pedir = (cuerpo, sesion = cliente) => sesion.post('/api/order', { clave: clave(), ...cuerpo });
  const stock = async () => (await srv.nueva().get(`/api/product/${prenda}`)).j.cantidad_stock;
  const estadoDe = async (id) => (await admin.get(`/api/order/${id}`)).j;

  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    clienteId = cliente.perfil.cliente_id;
    categoria = (await admin.post('/api/category', { nombre_categoria: 'Pedidos de prueba' })).j.categoria_id;
    precio = 35000;
    prenda = (await admin.post('/api/product', { nombre_producto: 'Blusa de pedidos', categoria_id: categoria, precio, color: 'Rosa,Negro', estado: 'activo', stock_tallas: { M: 30, L: 30 } })).j.producto_id;
  });
  after(() => srv && srv.detener());

  describe('crear un pedido', () => {
    test('se rechaza sin dirección, sin prendas, con una talla inventada o con una cantidad decimal', async () => {
      assert.equal((await pedir({ detalles: lineas() })).s, 400, 'sin dirección');
      assert.equal((await pedir({ direccion_envio: DIRECCION, detalles: [] })).s, 400, 'sin prendas');
      assert.equal((await pedir({ direccion_envio: DIRECCION, detalles: lineas({ talla: 'ZZZ' }) })).s, 400, 'talla inventada');
      assert.equal((await pedir({ direccion_envio: DIRECCION, detalles: lineas({ cantidad: 1.5 }) })).s, 400, 'cantidad decimal');
    });

    test('el servidor ignora el total que mande el cliente, guarda talla y color y descuenta el stock', async () => {
      const antes = await stock();
      const r = await pedir({ direccion_envio: DIRECCION, total: 1, detalles: lineas({ cantidad: 2 }) });
      assert.equal(r.s, 201, r.texto);
      assert.equal(Number(r.j.total), precio * 2);
      assert.equal(await stock(), antes - 2);
      const propio = (await cliente.get('/api/order')).j.find((o) => o.orden_id === r.j.orden_id);
      const linea = propio.Detalles[0];
      assert.equal(linea.talla, 'M');
      assert.equal(linea.color, 'Rosa');
    });

    test('una venta del personal necesita cliente, y el personal no puede crear un pedido ya cancelado', async () => {
      assert.equal((await pedir({ detalles: lineas() }, admin)).s, 400, 'sin cliente');
      const entregada = await pedir({ cliente_id: clienteId, estado: 'entregada', detalles: lineas() }, admin);
      assert.equal(entregada.s, 201, entregada.texto);
      const cancelada = await pedir({ cliente_id: clienteId, estado: 'cancelada', detalles: lineas() }, admin);
      assert.equal(cancelada.s, 201, cancelada.texto);
      assert.notEqual(cancelada.j.estado, 'cancelada');
    });
  });

  describe('estados', () => {
    let id; let antes;
    before(async () => {
      antes = await stock();
      id = (await pedir({ direccion_envio: DIRECCION, detalles: lineas({ cantidad: 2 }) })).j.orden_id;
    });

    test('el cliente no cambia el estado; un estado inválido se rechaza', async () => {
      assert.equal((await cliente.put(`/api/order/${id}`, { estado: 'entregada' })).s, 403);
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'volando' })).s, 400);
    });

    test('editar un pedido no cambia su total ni acepta nuevas líneas', async () => {
      await admin.put(`/api/order/${id}`, { total: 1, notas: 'n' });
      assert.equal(Number((await estadoDe(id)).total), precio * 2);
      assert.equal((await admin.put(`/api/order/${id}`, { detalles: [] })).s, 400);
    });

    test('solo se avanza: pendiente a enviada a entregada, sin volver atrás', async () => {
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'enviada' })).s, 200);
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'pendiente' })).s, 400);
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'entregada' })).s, 200);
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'pendiente' })).s, 400);
    });

    test('cancelar devuelve el stock y un pedido cancelado no se reabre', async () => {
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'cancelada' })).s, 200);
      assert.equal(await stock(), antes);
      assert.equal((await admin.put(`/api/order/${id}`, { estado: 'pendiente' })).s, 400);
    });

    test('volver a pedir usa la talla guardada', async () => {
      assert.equal((await cliente.post(`/api/order/${id}/reorder`)).s, 200);
      const fila = (await cliente.get(`/api/cart/cliente/${clienteId}`)).j.find((f) => f.producto_id === prenda && f.talla === 'M');
      assert.ok(fila, 'la prenda vuelve al carrito con su talla');
    });
  });

  describe('líneas del pedido', () => {
    test('se leen, pero no se pueden crear, cambiar ni borrar a mano; el total no se mueve', async () => {
      const o = (await pedir({ direccion_envio: DIRECCION, detalles: lineas() })).j;
      const det = (await cliente.get(`/api/orderDetail/orden/${o.orden_id}`)).j;
      assert.ok(Array.isArray(det));
      assert.equal(det.length, 1);
      assert.ok([404, 405].includes((await admin.post('/api/orderDetail', { orden_id: o.orden_id, producto_id: prenda, cantidad: 1, precio_unitario: 1 })).s));
      assert.ok([404, 405].includes((await admin.put(`/api/orderDetail/${det[0].detalle_id}`, { cantidad: 99 })).s));
      assert.ok([404, 405].includes((await admin.delete(`/api/orderDetail/${det[0].detalle_id}`)).s));
      assert.equal(Number((await estadoDe(o.orden_id)).total), precio);
    });
  });

  describe('pagos', () => {
    let o; let pago;
    before(async () => {
      o = (await pedir({ direccion_envio: DIRECCION, detalles: lineas() })).j;
      pago = await cliente.post('/api/payment', { orden_id: o.orden_id, metodo_pago: 'Por confirmar' });
    });

    test('el cliente abre el pago de su pedido, una sola vez', async () => {
      assert.equal(pago.s, 201, pago.texto);
      assert.equal((await cliente.post('/api/payment', { orden_id: o.orden_id, metodo_pago: 'Por confirmar' })).s, 409);
    });

    test('un pedido que no es una lista de números enteros se rechaza', async () => {
      assert.ok([400, 403].includes((await cliente.post('/api/payment', { orden_id: [] })).s));
    });

    test('solo el personal edita pagos; el estado debe ser válido y el monto y el pedido no se editan', async () => {
      assert.equal((await cliente.put(`/api/payment/${pago.j.pago_id}`, { estado_pago: 'completado' })).s, 403);
      assert.equal((await admin.put(`/api/payment/${pago.j.pago_id}`, { estado_pago: 'regalado' })).s, 400);
      // Un pago completado necesita un método de pago real; "Por confirmar" solo vale mientras está pendiente.
      const sinMetodo = await admin.put(`/api/payment/${pago.j.pago_id}`, { estado_pago: 'completado' });
      assert.equal(sinMetodo.s, 400, sinMetodo.texto);
      const mod = await admin.put(`/api/payment/${pago.j.pago_id}`, { monto: 1, orden_id: 999, estado_pago: 'completado', metodo_pago: 'Transferencia' });
      assert.equal(mod.s, 200, mod.texto);
      assert.equal(Number(mod.j.monto), Number(o.total));
      assert.equal(mod.j.orden_id, o.orden_id);
      assert.equal((await admin.put(`/api/payment/${pago.j.pago_id}`, { monto: 5 })).s, 400, 'sin cambios válidos');
    });

    test('tras un pago fallido se puede abrir otro', async () => {
      await admin.put(`/api/payment/${pago.j.pago_id}`, { estado_pago: 'fallido' });
      assert.equal((await cliente.post('/api/payment', { orden_id: o.orden_id, metodo_pago: 'Por confirmar' })).s, 201);
    });
  });

  describe('lo que está en uso no se borra, y los datos repetidos o inválidos se rechazan', () => {
    test('categoría, prenda y cliente con historial: 409', async () => {
      await pedir({ direccion_envio: DIRECCION, detalles: lineas() });
      assert.equal((await admin.delete(`/api/category/${categoria}`)).s, 409);
      assert.equal((await admin.delete(`/api/product/${prenda}`)).s, 409);
      assert.equal((await admin.delete(`/api/client/${clienteId}`)).s, 409);
    });

    test('una categoría repetida da 409', async () => {
      assert.equal((await admin.post('/api/category', { nombre_categoria: 'Pedidos de prueba' })).s, 409);
    });

    test('prendas: precio no numérico 400, categoría inexistente 400 o 404, nombre repetido 409', async () => {
      const prod = (extra) => admin.post('/api/product', { nombre_producto: `Otra ${Math.random()}`, categoria_id: categoria, precio: 10000, cantidad_stock: 3, estado: 'activo', ...extra });
      assert.equal((await prod({ precio: 'abc' })).s, 400);
      assert.ok([400, 404].includes((await prod({ categoria_id: 9999 })).s));
      assert.equal((await prod({ nombre_producto: 'Blusa de pedidos' })).s, 409);
    });

    test('clientes: correo inválido 400, correo repetido 409', async () => {
      assert.equal((await admin.post('/api/client', { nombre: 'A', apellido: 'B', correo_electronico: 'no-es-correo', autoriza_datos: true })).s, 400);
      const repetido = (await admin.get('/api/client')).j[0].correo_electronico;
      assert.equal((await admin.post('/api/client', { nombre: 'A', apellido: 'B', correo_electronico: repetido, autoriza_datos: true })).s, 409);
    });

    test('un usuario sin ventas se borra y un nivel de acceso que no existe se rechaza', async () => {
      const u = await admin.post('/api/user', { nombre: 'ConRol', apellido: 'X', correo_electronico: 'conrol@prueba.test', contrasena: 'Clave-12345', acepta_politicas: true });
      assert.equal(u.s, 201, u.texto);
      assert.ok([400, 404].includes((await admin.post(`/api/user/${u.j.usuario_id}`, { rol_id: 999 })).s));
      assert.equal((await admin.delete(`/api/user/${u.j.usuario_id}`)).s, 200);
    });

    test('el administrador no cambia su propio nivel ni se desactiva', async () => {
      const id = admin.perfil.usuario_id;
      assert.equal((await admin.post(`/api/user/${id}`, { rol_id: 1 })).s, 400);
      assert.equal((await admin.post(`/api/user/${id}`, { estado: 'inactivo' })).s, 400);
    });
  });
});
