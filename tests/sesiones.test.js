'use strict';
// Sesiones y recuperación de contraseña: lo que se cierra sigue cerrado aunque se reinicie el servidor, los códigos de
// recuperación viven en la base de datos (se gastan una sola vez y no se guardan en claro) y cambiar la contraseña
// cierra las demás sesiones.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');

const CLAVE = 'Clave-12345';

describe('sesiones y recuperación de contraseña', () => {
  let srv;
  before(async () => { srv = await crearServidor(); });
  after(() => srv && srv.detener());

  const registrar = async (correo) => {
    const s = srv.nueva();
    const r = await s.post('/api/user', { nombre: 'Per', apellido: 'Sona', correo_electronico: correo, contrasena: CLAVE, acepta_politicas: true });
    assert.equal(r.s, 201, r.texto);
    return { s, usuario_id: r.j.usuario_id };
  };
  const ingresar = async (correo, clave = CLAVE) => {
    const s = srv.nueva();
    const r = await s.entrar({ correo, clave });
    assert.equal(r.s, 200, r.texto);
    return s;
  };
  // El código de recuperación sale por consola (el correo no se envía de verdad en las pruebas).
  const pedirCodigo = async (sesion, correo) => {
    const antes = srv.salida().length;
    const r = await sesion.post('/api/user/Codigo/Verificar', { correo_electronico: correo });
    assert.equal(r.s, 200, r.texto);
    const m = await srv.esperarSalida(new RegExp(`\\[RECUPERACIÓN\\][^\\n]*${encodeURIComponent(correo).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*code=(\\d{6})`));
    assert.ok(srv.salida().length > antes);
    return m[1];
  };
  const restablecer = (sesion, correo, code, newPassword) => sesion.post('/api/user/verificar-codigo/code', { correo_electronico: correo, code, newPassword });

  describe('sesión cerrada', () => {
    test('una cookie copiada no sirve después de cerrar la sesión, ni tras reiniciar el servidor; otra sesión abierta sí sigue', async () => {
      const correo = 'ses@prueba.test';
      await registrar(correo);
      const a = await ingresar(correo);
      const otra = await ingresar(correo);
      const copia = srv.nueva();
      copia.cookie = a.cookie; // alguien se quedó con una copia de la cookie
      assert.equal((await a.get('/api/user/yo/permisos')).s, 200);
      assert.equal((await a.post('/api/user/logout')).s, 200);
      assert.equal((await copia.get('/api/user/yo/permisos')).s, 401, 'cerrada: la copia ya no sirve');
      await srv.reiniciar();
      assert.equal((await copia.get('/api/user/yo/permisos')).s, 401, 'tras reiniciar sigue sin servir');
      assert.equal((await otra.get('/api/user/yo/permisos')).s, 200, 'la sesión que no se cerró sigue activa');
    });
  });

  describe('cambiar la contraseña', () => {
    test('cierra las demás sesiones, mantiene la actual, y la clave vieja deja de servir', async () => {
      const correo = 'cambio@prueba.test';
      const { usuario_id } = await registrar(correo);
      const actual = await ingresar(correo);
      const otra = await ingresar(correo);
      assert.equal((await otra.get('/api/user/yo/permisos')).s, 200);
      const r = await actual.post(`/api/user/${usuario_id}`, { Antigua_contrasena: CLAVE, nueva_contrasena: 'Nueva-clave-77' });
      assert.equal(r.s, 200, r.texto);
      assert.equal((await actual.get('/api/user/yo/permisos')).s, 200, 'la sesión que cambió la clave sigue abierta');
      assert.equal((await otra.get('/api/user/yo/permisos')).s, 401, 'las otras sesiones se cerraron');
      assert.equal((await srv.nueva().entrar({ correo, clave: 'Nueva-clave-77' })).s, 200);
      assert.equal((await srv.nueva().entrar({ correo, clave: CLAVE })).s, 401);
    });

    test('con la contraseña actual equivocada responde 400 (no 401) y la sesión sigue abierta', async () => {
      const correo = 'cambio2@prueba.test';
      const { usuario_id } = await registrar(correo);
      const s = await ingresar(correo);
      const r = await s.post(`/api/user/${usuario_id}`, { Antigua_contrasena: 'incorrecta-1', nueva_contrasena: 'Nueva-clave-99' });
      assert.equal(r.s, 400, r.texto);
      assert.equal((await s.get('/api/user/yo/permisos')).s, 200);
    });
  });

  describe('código de recuperación', () => {
    test('sigue valiendo tras reiniciar, se rechaza si es otro y se gasta una sola vez', async () => {
      const correo = 'rec@prueba.test';
      const { s } = await registrar(correo);
      const codigo = await pedirCodigo(s, correo);
      assert.equal((await restablecer(s, correo, '000000', 'Nueva-12345')).s, 400, 'un código equivocado se rechaza');
      await srv.reiniciar();
      const bueno = await restablecer(s, correo, codigo, 'Nueva-12345');
      assert.equal(bueno.s, 200, bueno.texto);
      assert.equal((await srv.nueva().entrar({ correo, clave: 'Nueva-12345' })).s, 200, 'la clave nueva sirve para entrar');
      assert.equal((await restablecer(s, correo, codigo, 'Otra-123456')).s, 400, 'el código ya no se puede usar otra vez');
    });

    test('no se guarda en claro en la base de datos', async () => {
      const correo = 'cifrado@prueba.test';
      const { s } = await registrar(correo);
      const codigo = await pedirCodigo(s, correo);
      const db = abrir(srv.archivo);
      try {
        const filas = await db.todas('SELECT * FROM CodigosRecuperacion WHERE correo = ?', [correo]);
        assert.equal(filas.length, 1);
        assert.ok(!JSON.stringify(filas[0]).includes(codigo));
      } finally { await db.cerrar(); }
    });

    test('los intentos fallidos también se recuerdan al reiniciar: tras 5, ni el código correcto entra (429)', async () => {
      const correo = 'intentos@prueba.test';
      const { s } = await registrar(correo);
      const codigo = await pedirCodigo(s, correo);
      for (let i = 0; i < 5; i++) await restablecer(s, correo, '111111', 'Nueva-12345');
      await srv.reiniciar();
      const tras = await restablecer(s, correo, codigo, 'Nueva-12345');
      assert.equal(tras.s, 429, tras.texto);
    });

    test('un código vacío o que no es texto se rechaza con un mensaje claro', async () => {
      const correo = 'vacio@prueba.test';
      const { s } = await registrar(correo);
      const vacio = await s.post('/api/user/verificar-codigo/code', { correo_electronico: correo, codigo: '' });
      assert.equal(vacio.s, 400);
      assert.match(vacio.j.message, /código/i);
      assert.equal((await s.post('/api/user/verificar-codigo/code', { correo_electronico: correo, codigo: { a: 1 } })).s, 400);
    });
  });
});
