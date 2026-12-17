'use strict';
// Permisos por persona: el administrador decide, usuario por usuario, qué puede hacer el personal del panel.
// Cada bloque usa una cuenta distinta con los permisos que se quieren probar (en la API y en las pantallas).

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

const CLAVE = 'Clave-12345';
const estado = (r, esperado, detalle = '') => assert.equal(r.s, esperado, `${detalle} ${r.texto}`.trim());
// A dónde manda una pantalla (null si abre sin redirigir).
const destino = async (sesion, ruta) => {
  const r = await sesion.get(ruta);
  return r.s === 302 ? r.cab.get('location') : null;
};

describe('permisos por usuario', () => {
  let srv; let admin; let vendedor; let cliente; let adminId;
  const crear = (nombre, permisos, extra = {}) => admin.post('/api/user', {
    nombre, apellido: 'Permisos', correo_electronico: `${nombre.toLowerCase()}@prueba.test`, contrasena: CLAVE, rol_id: 2, permisos, ...extra,
  });
  // Crea una cuenta del panel con esos permisos y devuelve su sesión abierta y lo que respondió el servidor al crearla.
  const persona = async (nombre, permisos) => {
    const creada = await crear(nombre, permisos);
    estado(creada, 201);
    const sesion = srv.nueva();
    const ingreso = await sesion.entrar({ correo: `${nombre.toLowerCase()}@prueba.test`, clave: CLAVE });
    estado(ingreso, 200);
    return { sesion, creada: creada.j, ingreso: ingreso.j, id: creada.j.usuario_id };
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
    adminId = admin.perfil.usuario_id;
  });
  after(() => srv && srv.detener());

  describe('catálogo', () => {
    test('el administrador ve el catálogo y los permisos de fábrica; no hay permiso de usuarios', async () => {
      const r = await admin.get('/api/user/permisos/catalogo');
      estado(r, 200);
      assert.equal(r.j.catalogo.length, 8);
      assert.ok(r.j.predeterminados.includes('ventas.crear'));
      assert.ok(!r.j.catalogo.some((p) => p.clave.startsWith('usuarios')));
    });

    test('el personal y los clientes no ven el catálogo', async () => {
      estado(await vendedor.get('/api/user/permisos/catalogo'), 403);
      estado(await cliente.get('/api/user/permisos/catalogo'), 403);
    });
  });

  describe('quien solo puede ver ventas', () => {
    let a; let id;
    before(async () => { ({ sesion: a, id } = await persona('Alfa', ['ventas.ver', 'hack', 'ventas.ver'])); });

    test('las claves inventadas y repetidas se descartan, y el ingreso devuelve sus permisos', async () => {
      const r = await admin.get('/api/user');
      assert.deepEqual(r.j.find((u) => u.usuario_id === id).permisos, ['ventas.ver']);
      assert.deepEqual(a.perfil.permisos, ['ventas.ver']);
    });

    test('puede ver ventas, pagos y clientes', async () => {
      for (const ruta of ['/api/order', '/api/payment', '/api/client']) estado(await a.get(ruta), 200, ruta);
    });

    test('no puede registrar, cambiar ni borrar nada', async () => {
      const intentos = [
        ['POST', '/api/order', { cliente_id: 1, detalles: [] }], ['PUT', '/api/order/1', { estado: 'entregada' }], ['DELETE', '/api/order/1'],
        ['POST', '/api/payment', { orden_id: 1, metodo_pago: 'Efectivo', monto: 1 }], ['POST', '/api/product', { nombre_producto: 'x' }],
        ['POST', '/api/category', { nombre_categoria: 'x' }], ['POST', '/api/client', { nombre: 'x', apellido: 'y' }],
        ['PUT', '/api/client/1', { nombre: 'x' }], ['DELETE', '/api/client/1'], ['GET', '/api/user'], ['GET', '/api/user/permisos/catalogo'],
      ];
      for (const [metodo, ruta, cuerpo] of intentos) estado(await a.f(metodo, ruta, cuerpo), 403, `${metodo} ${ruta}`);
    });

    test('solo abre las pantallas de su permiso; las demás lo devuelven al inicio del panel', async () => {
      estado(await a.get('/panel/ventas'), 200);
      estado(await a.get('/panel'), 200);
      estado(await a.get('/panel/perfil'), 200);
      for (const ruta of ['/panel/productos', '/panel/nueva-venta', '/panel/reportes', '/panel/usuarios']) assert.equal(await destino(a, ruta), '/panel', ruta);
    });

    test('nadie se asigna permisos ni nivel a sí mismo', async () => {
      // El servidor puede responder que sí o que no; lo que importa es que no cambie nada.
      await a.post(`/api/user/${id}`, { permisos: ['ventas.ver', 'ventas.gestionar', 'productos.editar', 'clientes.editar', 'reportes.ver'] });
      await a.post(`/api/user/${id}`, { rol_id: 3 });
      const yo = await a.get('/api/user/yo/permisos');
      estado(yo, 200);
      assert.equal(yo.j.rol_id, 2);
      assert.deepEqual(yo.j.permisos, ['ventas.ver']);
    });

    test('el personal no puede cambiar el nivel, el estado ni los permisos de otra cuenta', async () => {
      const antes = (await admin.get('/api/user')).j.find((u) => u.usuario_id === adminId);
      for (const cuerpo of [{ rol_id: 1 }, { estado: 'inactivo' }, { permisos: [] }]) {
        const r = await a.post(`/api/user/${adminId}`, cuerpo);
        assert.ok(r.s >= 400, `${JSON.stringify(cuerpo)} -> ${r.s} ${r.texto}`);
      }
      const despues = (await admin.get('/api/user')).j.find((u) => u.usuario_id === adminId);
      assert.equal(despues.rol_id, antes.rol_id);
      assert.equal(despues.estado, antes.estado);
    });

    test('cuando el administrador le cambia los permisos, valen sin volver a entrar; "editar" incluye "ver"', async () => {
      const cambio = await admin.post(`/api/user/${id}`, { permisos: ['ventas.gestionar', 'productos.editar'] });
      estado(cambio, 200);
      assert.deepEqual([...cambio.j.permisos].sort(), ['productos.editar', 'productos.ver', 'ventas.gestionar', 'ventas.ver']);
      estado(await a.put('/api/order/99999', { estado: 'entregada' }), 404, 'ya puede cambiar ventas (el pedido no existe)');
      assert.ok([400, 409].includes((await a.post('/api/product', { nombre_producto: '' })).s), 'ya llega a validar el formulario de prendas');
      assert.equal(await destino(a, '/panel/reportes'), '/panel');
      estado(await a.get('/panel/productos'), 200);
    });
  });

  describe('validaciones del administrador', () => {
    let id;
    before(async () => { ({ id } = await persona('Validar', ['ventas.ver'])); });

    test('permisos que no son una lista se rechazan, al editar y al crear', async () => {
      estado(await admin.post(`/api/user/${id}`, { permisos: 'todos' }), 400);
      estado(await crear('Lista', 'si'), 400);
    });

    test('el administrador no cambia sus propios permisos y tiene todos', async () => {
      estado(await admin.post(`/api/user/${adminId}`, { permisos: [] }), 400);
      const yo = (await admin.get('/api/user')).j.find((u) => u.usuario_id === adminId);
      assert.ok(yo.permisos.includes('usuarios.gestionar'));
      for (const p of (await admin.get('/api/user/permisos/catalogo')).j.catalogo) assert.ok(yo.permisos.includes(p.clave), p.clave);
    });

    test('un usuario que solo es de la tienda no guarda permisos ni se le pueden dar aparte', async () => {
      const u = await admin.post('/api/user', { nombre: 'Solo', apellido: 'Tienda', correo_electronico: 'solo@prueba.test', contrasena: CLAVE, acepta_politicas: true, permisos: ['reportes.ver'] });
      estado(u, 201);
      assert.deepEqual(u.j.permisos, []);
      estado(await admin.post(`/api/user/${u.j.usuario_id}`, { permisos: ['reportes.ver'] }), 400);
    });
  });

  describe('cambio de nivel', () => {
    test('pasar a solo tienda borra los permisos, al volver al panel recupera los de fábrica y un administrador tiene todos', async () => {
      const { sesion, id } = await persona('Nivel', ['reportes.ver']);
      const aTienda = await admin.post(`/api/user/${id}`, { rol_id: 1 });
      assert.deepEqual(aTienda.j.permisos, []);
      assert.equal(await destino(sesion, '/panel'), '/indexCliente');
      const alPanel = await admin.post(`/api/user/${id}`, { rol_id: 2 });
      assert.ok(alPanel.j.permisos.includes('ventas.crear'));
      assert.ok(!alPanel.j.permisos.includes('reportes.ver'));
      const comoAdmin = await admin.post(`/api/user/${id}`, { rol_id: 3 });
      assert.ok(comoAdmin.j.permisos.includes('usuarios.gestionar'));
      assert.ok(comoAdmin.j.permisos.includes('reportes.ver'));
    });
  });

  describe('quien solo ve reportes', () => {
    test('ve ventas, pagos, clientes y prendas, pero no registra nada; abre Reportes y no Ventas', async () => {
      const { sesion: b } = await persona('Beta', ['reportes.ver']);
      for (const ruta of ['/api/order', '/api/payment', '/api/client', '/api/product']) estado(await b.get(ruta), 200, ruta);
      estado(await b.post('/api/payment', { orden_id: 1 }), 403);
      estado(await b.post('/api/order', {}), 403);
      estado(await b.get('/panel/reportes'), 200);
      assert.equal(await destino(b, '/panel/ventas'), '/panel');
    });
  });

  describe('quien solo registra ventas', () => {
    test('elige y crea clientes, valida la venta, no ve la lista de ventas ni borra clientes', async () => {
      const { sesion: c } = await persona('Gama', ['ventas.crear']);
      estado(await c.get('/api/client'), 200);
      estado(await c.post('/api/client', { nombre: 'Cli', apellido: 'Mostrador', correo_electronico: 'mostrador@prueba.test', autoriza_datos: true }), 201);
      estado(await c.post('/api/order', { cliente_id: 1, detalles: [] }), 400);
      estado(await c.get('/api/order'), 403);
      estado(await c.delete('/api/client/1'), 403);
      estado(await c.get('/panel/nueva-venta'), 200);
    });
  });

  describe('sin permisos y con los de fábrica', () => {
    test('sin permisos el panel abre pero ninguna lista, y cada pantalla vuelve al inicio', async () => {
      const { sesion: d } = await persona('Delta', []);
      estado(await d.get('/panel'), 200);
      estado(await d.get('/api/order'), 403);
      estado(await d.get('/api/client'), 403);
      for (const p of ['ventas', 'productos', 'clientes', 'reportes', 'nueva-venta', 'usuarios']) assert.equal(await destino(d, `/panel/${p}`), '/panel', p);
    });

    test('una cuenta sin permisos guardados tiene los de fábrica', () => {
      const permisos = vendedor.perfil.permisos;
      assert.ok(permisos.includes('ventas.gestionar'));
      assert.ok(permisos.includes('productos.editar'));
      assert.ok(!permisos.includes('reportes.ver'));
    });
  });

  describe('cliente y visitante', () => {
    test('un cliente no tiene permisos de panel, ni ve usuarios, ni entra a sus pantallas', async () => {
      const yo = await cliente.get('/api/user/yo/permisos');
      assert.deepEqual(yo.j.permisos, []);
      estado(await cliente.get('/api/user'), 403);
      assert.equal(await destino(cliente, '/panel/ventas'), '/indexCliente');
      assert.equal(await destino(cliente, '/panel/usuarios'), '/indexCliente');
    });

    test('sin sesión no hay permisos', async () => {
      estado(await srv.nueva().get('/api/user/yo/permisos'), 401);
    });
  });

});
