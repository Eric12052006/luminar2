'use strict';
// Quién puede qué: visitante, cliente, vendedora y administrador. Cubre el acceso a la API y a las pantallas, el registro
// (nadie se hace administrador), que un cliente solo toque lo suyo, y que las ventas del personal descuenten y devuelvan stock.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor, CUENTAS } = require('./ayuda/servidor');

const estado = (r, esperado, detalle = '') => assert.equal(r.s, esperado, `${detalle} ${r.texto}`.trim());
const registrar = (sesion, correo, extra = {}) => sesion.post('/api/user', { nombre: 'Persona', apellido: 'Prueba', correo_electronico: correo, contrasena: 'Clave-12345', acepta_politicas: true, ...extra });

describe('permisos por tipo de persona', () => {
  let srv; let visitante; let admin; let vendedor; let cliente; let clienteId; let prenda;
  let n = 0;
  const clave = () => { n += 1; return `clave-permisos-${n}-prueba`; };
  const stockDe = async (id) => (await visitante.get(`/api/product/${id}`)).j.cantidad_stock;

  before(async () => {
    srv = await crearServidor({ demo: true });
    ({ admin, vendedor, cliente } = await srv.cuentas());
    visitante = srv.nueva();
    clienteId = cliente.perfil.cliente_id;
    const productos = (await visitante.get('/api/product')).j;
    prenda = productos.find((p) => p.estado !== 'inactivo' && Number(p.cantidad_stock) >= 10);
    assert.ok(prenda, 'el catálogo de ejemplo debería traer una prenda activa con stock');
  });
  after(() => srv && srv.detener());

  describe('visitante', () => {
    for (const [metodo, ruta] of [['GET', '/api/user'], ['GET', '/api/client'], ['GET', '/api/order'], ['GET', '/api/payment'], ['GET', '/api/cart'], ['DELETE', '/api/product/1'], ['POST', '/api/product']]) {
      test(`${metodo} ${ruta} pide iniciar sesión`, async () => {
        estado(await visitante.f(metodo, ruta, metodo === 'GET' ? undefined : {}), 401);
      });
    }

    test('puede ver productos y categorías', async () => {
      estado(await visitante.get('/api/product'), 200);
      estado(await visitante.get('/api/category'), 200);
    });

    test('las pantallas privadas lo mandan al inicio de sesión; el inicio y la página 404 responden', async () => {
      for (const ruta of ['/panel', '/panel/ventas', '/cartCliente']) {
        const r = await visitante.get(ruta);
        assert.equal(r.s, 302, ruta);
        assert.equal(r.cab.get('location'), '/login', ruta);
      }
      estado(await visitante.get('/'), 200);
      estado(await visitante.get('/login'), 200);
      estado(await visitante.get('/no-existe'), 404);
    });
  });

  describe('registro', () => {
    test('crea una cuenta de cliente, ignora rol_id=3 y no devuelve la contraseña', async () => {
      const r = await registrar(srv.nueva(), 'registro1@prueba.test', { rol_id: 3 });
      estado(r, 201);
      assert.equal(r.j.rol_id, 1, 'quien se registra siempre queda como cliente');
      assert.equal('contrasena' in r.j, false);
    });

    test('exige aceptar las políticas', async () => {
      const r = await srv.nueva().post('/api/user', { nombre: 'Sin', apellido: 'Acepta', correo_electronico: 'sinacepta@prueba.test', contrasena: 'Clave-12345' });
      estado(r, 400);
    });

    test('rechaza una contraseña débil', async () => {
      const r = await srv.nueva().post('/api/user', { nombre: 'x', correo_electronico: 'debil@prueba.test', contrasena: 'abc', acepta_politicas: true });
      estado(r, 400);
    });

    test('quien se registra puede crear su ficha de cliente, que queda con el correo de su cuenta', async () => {
      const nueva = srv.nueva();
      estado(await registrar(nueva, 'ficha1@prueba.test'), 201);
      const ficha = await nueva.post('/api/client', { nombre: 'Persona', apellido: 'Prueba', correo_electronico: 'otro-correo@prueba.test', telefono: '3000000000' });
      assert.ok([200, 201].includes(ficha.s), ficha.texto);
      assert.equal(ficha.j.correo_electronico, 'ficha1@prueba.test');
    });
  });

  describe('cliente', () => {
    test('no puede usar las rutas del personal', async () => {
      for (const [metodo, ruta] of [['GET', '/api/user'], ['GET', '/api/client'], ['GET', '/api/payment'], ['GET', '/api/cart'], ['GET', '/api/wishlist'], ['POST', '/api/product'], ['DELETE', '/api/product/1'], ['PUT', '/api/order/1'], ['DELETE', '/api/order/1']]) {
        estado(await cliente.f(metodo, ruta, metodo === 'GET' ? undefined : {}), 403, `${metodo} ${ruta}`);
      }
    });

    test('ve su ficha y su carrito, y no los de otra persona', async () => {
      estado(await cliente.get(`/api/client/${clienteId}`), 200);
      estado(await cliente.get(`/api/cart/cliente/${clienteId}`), 200);
      estado(await cliente.get(`/api/client/${clienteId + 99}`), 403);
      estado(await cliente.get(`/api/cart/cliente/${clienteId + 99}`), 403);
      estado(await cliente.get(`/api/wishlist/count?clienteId=${clienteId + 99}`), 403);
    });

    test('el cliente_id que manda en el carrito se cambia por el suyo', async () => {
      const r = await cliente.post('/api/cart/cart', { cliente_id: clienteId + 99, producto_id: prenda.producto_id, cantidad: 1 });
      estado(r, 201);
      assert.equal(r.j.cliente_id, clienteId);
    });

    test('un pedido sale con precio real, estado pendiente y a nombre del cliente, diga lo que diga el formulario', async () => {
      const r = await cliente.post('/api/order', {
        cliente_id: clienteId + 99, total: 1, estado: 'entregada', usuario_id: 3, direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: clave(),
        detalles: [{ producto_id: prenda.producto_id, cantidad: 2, precio_unitario: 1 }],
      });
      estado(r, 201);
      assert.equal(r.j.estado, 'pendiente');
      assert.equal(Number(r.j.total), Number(prenda.precio) * 2);
      assert.equal(r.j.cliente_id, clienteId);
    });

    test('solo lista sus pedidos, ve el suyo y puede volver a pedirlo', async () => {
      const pedido = (await cliente.post('/api/order', { direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: clave(), detalles: [{ producto_id: prenda.producto_id, cantidad: 1 }] })).j;
      const lista = await cliente.get('/api/order');
      estado(lista, 200);
      assert.ok(lista.j.length >= 1);
      assert.ok(lista.j.every((o) => o.cliente_id === clienteId), 'todos los pedidos son suyos');
      estado(await cliente.get(`/api/order/${pedido.orden_id}`), 200);
      estado(await cliente.post(`/api/order/${pedido.orden_id}/reorder`), 200);
    });

    test('entra a su pantalla y el panel lo manda a la tienda', async () => {
      estado(await cliente.get('/indexCliente'), 200);
      const r = await cliente.get('/panel');
      assert.equal(r.s, 302);
      assert.equal(r.cab.get('location'), '/indexCliente');
    });

    test('no se sube de nivel ni edita la cuenta de otra persona', async () => {
      const r = await cliente.post(`/api/user/${cliente.perfil.usuario_id}`, { rol_id: 3, estado: 'activo', nombre: 'Camila' });
      assert.notEqual(r.j && r.j.rol_id, 3);
      estado(await cliente.post('/api/user/1', { nombre: 'Hack' }), 403);
      const yo = await cliente.get('/api/user/yo/permisos');
      assert.equal(yo.j.rol_id, 1);
    });

    test('otro cliente no ve ni paga mi pedido', async () => {
      const pedido = (await cliente.post('/api/order', { direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: clave(), detalles: [{ producto_id: prenda.producto_id, cantidad: 1 }] })).j;
      const otro = srv.nueva();
      estado(await registrar(otro, 'cli2@prueba.test'), 201);
      estado(await otro.post('/api/client', { nombre: 'Otro', apellido: 'Dos', telefono: '3000000001' }), 201);
      estado(await otro.get(`/api/order/${pedido.orden_id}`), 403);
      estado(await otro.post('/api/payment', { orden_id: pedido.orden_id, metodo_pago: 'Efectivo', monto: 1 }), 403);
    });

    test('al cerrar sesión ya no entra a lo suyo', async () => {
      const otra = srv.nueva();
      estado(await otra.entrar(CUENTAS.cliente), 200);
      estado(await otra.get(`/api/cart/cliente/${clienteId}`), 200);
      estado(await otra.post('/api/user/logout'), 200);
      estado(await otra.get(`/api/cart/cliente/${clienteId}`), 401);
    });

    test('al iniciar sesión recibe su cliente_id', async () => {
      const r = await srv.nueva().entrar(CUENTAS.cliente);
      estado(r, 200);
      assert.equal(r.j.cliente_id, clienteId);
    });
  });

  describe('administrador', () => {
    test('ingresa, ve las listas, entra al panel y recorre la tienda como cliente', async () => {
      const r = await srv.nueva().entrar(CUENTAS.admin);
      estado(r, 200);
      assert.equal(r.j.rol_id, 3);
      for (const ruta of ['/api/user', '/api/client', '/api/order', '/api/payment', '/api/cart']) estado(await admin.get(ruta), 200, ruta);
      estado(await admin.get('/panel/usuarios'), 200);
      estado(await admin.get('/shopCliente'), 200);
    });

    test('con una contraseña equivocada responde 401', async () => {
      estado(await srv.nueva().entrar({ correo: CUENTAS.admin.correo, clave: 'mala-clave-1' }), 401);
    });

    test('crea una vendedora (nivel 2) y su propia sesión sigue valiendo', async () => {
      const r = await registrar(admin, 'vende2@prueba.test', { rol_id: 2 });
      estado(r, 201);
      assert.equal(r.j.rol_id, 2);
      estado(await admin.get('/api/user'), 200);
    });

    test('confirma o rechaza su contraseña actual', async () => {
      assert.equal((await admin.post('/api/user/verify-password', { contrasenaActual: CUENTAS.admin.clave })).j.esValida, true);
      assert.equal((await admin.post('/api/user/verify-password', { contrasenaActual: 'otra-1234' })).j.esValida, false);
    });

    test('rechaza un archivo que no es imagen al crear una prenda', async () => {
      const f = new FormData();
      f.append('nombre_producto', 'X');
      f.append('imagenes', new Blob(['<script>'], { type: 'text/html' }), 'a.html');
      estado(await admin.f('POST', '/api/product', f), 400);
    });
  });

  describe('vendedora', () => {
    test('ve clientes y pagos, pero no usuarios', async () => {
      estado(await vendedor.entrar(CUENTAS.vendedor), 200);
      assert.equal(vendedor.perfil.rol_id, 2);
      estado(await vendedor.get('/api/client'), 200);
      estado(await vendedor.get('/api/payment'), 200);
      estado(await vendedor.get('/api/user'), 403);
    });

    test('ya no existe la ruta de roles', async () => {
      estado(await vendedor.post('/api/role', { nombre_rol: 'X' }), 404);
      estado(await admin.get('/api/role'), 404);
    });

    test('entra a Ventas y el administrador es el único que entra a Usuarios', async () => {
      estado(await vendedor.get('/panel/ventas'), 200);
      const r = await vendedor.get('/panel/usuarios');
      assert.equal(r.s, 302);
      assert.equal(r.cab.get('location'), '/panel');
    });
  });

  describe('ventas del personal e inventario', () => {
    test('una venta toma el precio real, queda entregada y descuenta el stock', async () => {
      const antes = await stockDe(prenda.producto_id);
      const venta = await vendedor.post('/api/order', { cliente_id: clienteId, estado: 'entregada', clave: clave(), detalles: [{ producto_id: prenda.producto_id, cantidad: 3, precio_unitario: 1 }] });
      estado(venta, 201);
      assert.equal(Number(venta.j.total), Number(prenda.precio) * 3);
      assert.equal(venta.j.estado, 'entregada');
      assert.equal(await stockDe(prenda.producto_id), antes - 3);
    });

    test('rechaza vender más de lo que hay y el stock no cambia', async () => {
      const antes = await stockDe(prenda.producto_id);
      const r = await vendedor.post('/api/order', { cliente_id: clienteId, clave: clave(), detalles: [{ producto_id: prenda.producto_id, cantidad: 9999 }] });
      estado(r, 400);
      assert.match(r.j.message, /stock/i);
      assert.equal(await stockDe(prenda.producto_id), antes);
    });

    test('el pago toma el monto de la orden, no el que mande el formulario', async () => {
      const venta = (await vendedor.post('/api/order', { cliente_id: clienteId, estado: 'entregada', clave: clave(), detalles: [{ producto_id: prenda.producto_id, cantidad: 1 }] })).j;
      const pago = await vendedor.post('/api/payment', { orden_id: venta.orden_id, metodo_pago: 'Efectivo', monto: 1, estado_pago: 'completado' });
      estado(pago, 201);
      assert.equal(Number(pago.j.monto), Number(venta.total));
      assert.equal(pago.j.estado_pago, 'completado');
    });

    test('cancelar una venta devuelve el stock', async () => {
      const antes = await stockDe(prenda.producto_id);
      const venta = (await vendedor.post('/api/order', { cliente_id: clienteId, clave: clave(), detalles: [{ producto_id: prenda.producto_id, cantidad: 2 }] })).j;
      assert.equal(await stockDe(prenda.producto_id), antes - 2);
      estado(await admin.put(`/api/order/${venta.orden_id}`, { estado: 'cancelada' }), 200);
      assert.equal(await stockDe(prenda.producto_id), antes);
    });
  });

  describe('recuperación de contraseña', () => {
    test('pedir cambiar la clave sin el código no la cambia', async () => {
      const r = await visitante.post('/api/user/verificar-codigo/code', { correo_electronico: CUENTAS.admin.correo, newPassword: 'Hackeada-123' });
      estado(r, 400);
      estado(await srv.nueva().entrar(CUENTAS.admin), 200);
    });
  });
});
