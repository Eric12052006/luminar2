'use strict';
// Cuentas: el correo se guarda normalizado, el ingreso valida lo que recibe, cambiar el correo no pierde el carrito ni los
// pedidos, cada persona edita solo su ficha, y la política de seguridad del navegador (CSP) viene en cada página.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

const CLAVE = 'Clave-12345';

describe('cuentas', () => {
  let srv; let admin; let prenda;
  const registrar = (sesion, correo, nombre = 'Cli') => sesion.post('/api/user', { nombre, apellido: 'Prueba', correo_electronico: correo, contrasena: CLAVE, acepta_politicas: true });

  before(async () => {
    srv = await crearServidor();
    ({ admin } = await srv.cuentas());
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Cuentas de prueba' })).j.categoria_id;
    prenda = (await admin.post('/api/product', { nombre_producto: 'Prenda de cuentas', categoria_id: categoria, precio: 30000, stock_tallas: { M: 10 } })).j.producto_id;
  });
  after(() => srv && srv.detener());

  describe('el correo', () => {
    let usuarioId;
    test('con mayúsculas y espacios no crea una cuenta repetida, y se guarda normalizado', async () => {
      const r = await registrar(srv.nueva(), 'Cli.Mayus@Prueba.test');
      assert.equal(r.s, 201, r.texto);
      usuarioId = r.j.usuario_id;
      assert.equal((await registrar(srv.nueva(), 'cli.mayus@prueba.test', 'Dup')).s, 400);
      assert.equal((await registrar(srv.nueva(), '  CLI.mayus@prueba.test ', 'Dup')).s, 400);
      const guardado = (await admin.get('/api/user')).j.find((u) => u.usuario_id === usuarioId);
      assert.equal(guardado.correo_electronico, 'cli.mayus@prueba.test');
    });

    test('al ingresar se ignoran las mayúsculas y los espacios', async () => {
      const r = await srv.nueva().entrar({ correo: ' CLI.MAYUS@prueba.test ', clave: CLAVE });
      assert.equal(r.s, 200, r.texto);
    });
  });

  describe('el ingreso valida lo que recibe', () => {
    test('un correo o una contraseña que son objetos dan 400', async () => {
      const s = srv.nueva();
      assert.equal((await s.post('/api/user/login', { correo_electronico: { a: 1 }, contrasena: 'x' })).s, 400);
      assert.equal((await s.post('/api/user/login', { correo_electronico: 'a@b.co', contrasena: { a: 1 } })).s, 400);
    });

    test('un JSON mal formado da un mensaje claro, sin detalles del analizador', async () => {
      const r = await fetch(`${srv.base}/api/user/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{mal' });
      assert.equal(r.status, 400);
      assert.match((await r.json()).message, /formato/);
    });
  });

  describe('cambiar el correo', () => {
    let s; let usuarioId; let clienteId;
    before(async () => {
      s = srv.nueva();
      const r = await registrar(s, 'cambiar.correo@prueba.test');
      usuarioId = r.j.usuario_id;
      clienteId = (await s.post('/api/client', { nombre: 'Cli', apellido: 'Prueba' })).j.cliente_id;
      assert.equal((await s.post('/api/cart/cart', { cliente_id: clienteId, producto_id: prenda, cantidad: 1, talla: 'M' })).s, 201);
      assert.equal((await s.post('/api/order', { direccion_envio: 'Calle 1 # 2-3 Bogotá', clave: 'clave-cuentas-prueba', detalles: [{ producto_id: prenda, cantidad: 1, talla: 'M' }] })).s, 201);
    });

    test('un correo inválido o ya usado se rechaza', async () => {
      assert.equal((await s.post(`/api/user/${usuarioId}`, { correo_electronico: 'no-es-correo' })).s, 400);
      assert.equal((await s.post(`/api/user/${usuarioId}`, { correo_electronico: 'cli.mayus@prueba.test' })).s, 400);
    });

    test('con un correo nuevo la persona sigue viendo su carrito y sus pedidos', async () => {
      const r = await s.post(`/api/user/${usuarioId}`, { correo_electronico: 'cli.nuevo@prueba.test' });
      assert.equal(r.s, 200, r.texto);
      const carrito = await s.get(`/api/cart/cliente/${clienteId}`);
      assert.equal(carrito.s, 200);
      assert.ok(carrito.j.length >= 1);
      const pedidos = await s.get('/api/order');
      assert.equal(pedidos.s, 200);
      assert.ok(pedidos.j.length >= 1);
    });

    test('no se crea una ficha con un correo que ya es de otra ficha (409)', async () => {
      const repetido = (await admin.post('/api/client', { nombre: 'A', apellido: 'B', correo_electronico: 'cli.nuevo@prueba.test', autoriza_datos: true }));
      assert.equal(repetido.s, 409, repetido.texto);
    });
  });

  describe('la ficha de cliente', () => {
    test('cada cliente edita su teléfono, ciudad y dirección, y no la ficha de otro', async () => {
      const a = srv.nueva();
      const b = srv.nueva();
      await registrar(a, 'ficha.a@prueba.test', 'Ana');
      await registrar(b, 'ficha.b@prueba.test', 'Beto');
      const idA = (await a.post('/api/client', { nombre: 'Ana', apellido: 'Prueba' })).j.cliente_id;
      const idB = (await b.post('/api/client', { nombre: 'Beto', apellido: 'Prueba' })).j.cliente_id;
      const cambio = await a.put(`/api/client/${idA}`, { telefono: '3001234567', ciudad: 'Bogotá', direccion: 'Calle 9 # 8-7' });
      assert.equal(cambio.s, 200, cambio.texto);
      assert.equal(cambio.j.telefono, '3001234567');
      assert.equal(cambio.j.direccion, 'Calle 9 # 8-7');
      assert.equal((await a.get(`/api/client/${idA}`)).j.ciudad, 'Bogotá');
      assert.equal((await a.put(`/api/client/${idB}`, { telefono: '1' })).s, 403);
    });
  });

  describe('seguridad del navegador', () => {
    test('toda página trae una política de contenido que bloquea que otra web la incruste, y los objetos y la base externos', async () => {
      const r = await srv.nueva().get('/');
      const csp = r.cab.get('content-security-policy') || '';
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /frame-ancestors 'self'/);
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /base-uri 'self'/);
    });
  });
});
