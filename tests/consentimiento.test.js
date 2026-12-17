'use strict';
// Consentimiento de datos: queda anotado quién aceptó las políticas, cuándo y cuál versión. No se guarda la IP ni el
// navegador (no hace falta para probarlo y es un dato personal más). Quien ya estaba antes aparece "sin registro":
// no se inventa una aceptación que nadie dio.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor, CUENTAS, RAIZ } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const config = require('../config');

const clientePorCorreo = async (sesion, correo) => (await sesion.get('/api/client')).j.find((c) => c.correo_electronico === correo);

describe('consentimiento al registrarse', () => {
  let srv; let admin; let vendedor; let cliente;
  const registrar = (extra = {}) => srv.nueva().post('/api/user', {
    nombre: 'Lucía', apellido: 'Prado', correo_electronico: 'lucia@prueba.test', contrasena: 'Clave-12345',
    telefono: '3001234567', direccion: 'Calle 5 # 6-7', acepta_politicas: true, ...extra,
  });

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
  });
  after(() => srv && srv.detener());

  test('quien se registra deja anotado cuándo aceptó y qué versión de las políticas', async () => {
    const antes = Date.now();
    const r = await registrar();
    assert.equal(r.s, 201, r.texto);
    const lucia = await clientePorCorreo(admin, 'lucia@prueba.test');
    assert.ok(lucia && lucia.consentimiento, 'el cliente trae su consentimiento');
    assert.equal(lucia.consentimiento.version, config.VERSION_POLITICAS);
    assert.equal(lucia.consentimiento.origen, 'registro');
    assert.equal(lucia.consentimiento.vigente, true);
    const cuando = new Date(lucia.consentimiento.aceptado_en).getTime();
    assert.ok(cuando >= antes - 2000 && cuando <= Date.now() + 2000, 'la fecha es la del registro');
    // La clienta de las pruebas también se registró por la misma vía.
    assert.equal((await clientePorCorreo(admin, CUENTAS.cliente.correo)).consentimiento.origen, 'registro');
  });

  test('sin aceptar las políticas no se crea la cuenta ni el registro de aceptación', async () => {
    for (const acepta of [false, 'true', 1, undefined]) {
      const r = await registrar({ correo_electronico: 'sin-aceptar@prueba.test', acepta_politicas: acepta });
      assert.equal(r.s, 400, `acepta_politicas=${JSON.stringify(acepta)}: ${r.texto}`);
    }
    const db = abrir(srv.archivo);
    const filas = await db.todas('SELECT * FROM Consentimientos WHERE correo = ?', ['sin-aceptar@prueba.test']);
    const cuentas = await db.todas('SELECT usuario_id FROM Usuarios WHERE correo_electronico = ?', ['sin-aceptar@prueba.test']);
    await db.cerrar();
    assert.equal(filas.length, 0);
    assert.equal(cuentas.length, 0);
  });

  test('solo se guarda lo necesario: ni IP ni datos del navegador', async () => {
    const db = abrir(srv.archivo);
    const [fila] = await db.todas('SELECT * FROM Consentimientos ORDER BY consentimiento_id DESC LIMIT 1');
    await db.cerrar();
    assert.deepEqual(Object.keys(fila).sort(), ['aceptado_en', 'cliente_id', 'consentimiento_id', 'correo', 'documento', 'origen', 'responsable', 'usuario_id', 'version']);
    assert.equal(fila.documento, 'politicas');
  });

  test('una cuenta que crea el administrador para el personal no genera una aceptación', async () => {
    const db = abrir(srv.archivo);
    const filas = await db.todas('SELECT * FROM Consentimientos WHERE correo = ?', [CUENTAS.vendedor.correo]);
    await db.cerrar();
    assert.equal(filas.length, 0);
  });

  test('si el cliente cambia el correo de su cuenta, su aceptación sigue siendo suya', async () => {
    const yo = cliente.perfil.usuario_id;
    const r = await cliente.post(`/api/user/${yo}`, { correo_electronico: 'camila.nueva@prueba.test' });
    assert.equal(r.s, 200, r.texto);
    const camila = await clientePorCorreo(admin, 'camila.nueva@prueba.test');
    assert.ok(camila, 'la ficha siguió a la cuenta');
    assert.ok(camila.consentimiento, 'y su aceptación también');
    assert.equal(camila.consentimiento.origen, 'registro');
  });

  test('una aceptación de una versión anterior se marca como no vigente', async () => {
    const lucia = await clientePorCorreo(admin, 'lucia@prueba.test');
    const db = abrir(srv.archivo);
    await db.correr('UPDATE Consentimientos SET version = ? WHERE correo = ?', ['2020-01-01', 'lucia@prueba.test']);
    await db.cerrar();
    const despues = await clientePorCorreo(admin, 'lucia@prueba.test');
    assert.equal(despues.consentimiento.version, '2020-01-01');
    assert.equal(despues.consentimiento.vigente, false);
    assert.equal(lucia.cliente_id, despues.cliente_id);
  });
});

describe('clientes que crea el personal', () => {
  let srv; let admin; let vendedor;
  const datos = { nombre: 'Ana', apellido: 'Mora', correo_electronico: 'ana@prueba.test' };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor } = await srv.cuentas());
  });
  after(() => srv && srv.detener());

  test('exige confirmar que el cliente autorizó el uso de sus datos', async () => {
    for (const autoriza of [undefined, false, 'si', 1, 'true']) {
      const r = await vendedor.post('/api/client', { ...datos, autoriza_datos: autoriza });
      assert.equal(r.s, 400, `autoriza_datos=${JSON.stringify(autoriza)} -> ${r.s} ${r.texto}`);
      assert.match(r.j.message, /autoriz/i);
    }
    assert.equal(await clientePorCorreo(admin, 'ana@prueba.test'), undefined, 'no se creó el cliente');
  });

  test('con la confirmación se crea y queda anotado quién la registró en el mostrador', async () => {
    const r = await vendedor.post('/api/client', { ...datos, autoriza_datos: true });
    assert.equal(r.s, 201, r.texto);
    const ana = await clientePorCorreo(admin, 'ana@prueba.test');
    assert.equal(ana.consentimiento.origen, 'mostrador');
    assert.equal(ana.consentimiento.registrado_por, 'Vendedora Prueba');
    assert.equal(ana.consentimiento.version, config.VERSION_POLITICAS);
    assert.equal(ana.consentimiento.vigente, true);
  });

  test('si se corrige el correo de ese cliente, la aceptación lo acompaña', async () => {
    const ana = await clientePorCorreo(admin, 'ana@prueba.test');
    const r = await vendedor.put(`/api/client/${ana.cliente_id}`, { correo_electronico: 'ana.mora@prueba.test' });
    assert.equal(r.s, 200, r.texto);
    const despues = await clientePorCorreo(admin, 'ana.mora@prueba.test');
    assert.equal(despues.consentimiento.origen, 'mostrador');
  });

  test('un cliente que completa su propia ficha no tiene que autorizar otra vez', async () => {
    // Cuenta creada sin teléfono: se registró pero todavía no tiene ficha de cliente.
    const sesion = srv.nueva();
    const alta = await sesion.post('/api/user', { nombre: 'Sara', apellido: 'Gil', correo_electronico: 'sara@prueba.test', contrasena: 'Clave-12345', acepta_politicas: true });
    assert.equal(alta.s, 201, alta.texto);
    const ficha = await sesion.post('/api/client', { nombre: 'Sara', apellido: 'Gil', telefono: '3000000000' });
    assert.equal(ficha.s, 201, ficha.texto);
    // Su aceptación es la del registro: sigue enlazada por el correo.
    assert.equal((await clientePorCorreo(admin, 'sara@prueba.test')).consentimiento.origen, 'registro');
  });
});

describe('clientes de antes del consentimiento', () => {
  let srv; let admin;
  before(async () => {
    srv = await crearServidor({
      admin: false,
      preparar: async (archivo) => {
        const db = abrir(archivo);
        await db.ejecutar(fs.readFileSync(path.join(RAIZ, 'tests', 'fixtures', 'esquema-original.sql'), 'utf8'));
        await db.cerrar();
      },
    });
    admin = await srv.entrar({ correo: 'admin@viejo.test', clave: 'Clave-12345' });
  });
  after(() => srv && srv.detener());

  test('aparecen sin registro: no se inventa una aceptación que nadie dio', async () => {
    const lista = (await admin.get('/api/client')).j;
    assert.ok(lista.length >= 1);
    assert.ok(lista.every((c) => c.consentimiento === null), JSON.stringify(lista.map((c) => c.consentimiento)));
    const db = abrir(srv.archivo);
    const [{ n }] = await db.todas('SELECT COUNT(*) AS n FROM Consentimientos');
    await db.cerrar();
    assert.equal(n, 0, 'la migración no rellena aceptaciones');
  });
});

describe('versión de las políticas', () => {
  test('la versión que se guarda es la misma fecha que muestran las páginas de políticas', () => {
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    for (const pagina of ['politicas-de-uso.html', 'privacy-policy.html']) {
      const html = fs.readFileSync(path.join(RAIZ, 'views', pagina), 'utf8');
      const m = /Última actualización:\s*(\d{1,2}) de ([a-záéíóú]+) de (\d{4})/i.exec(html);
      assert.ok(m, `${pagina} no dice cuándo se actualizó`);
      const iso = `${m[3]}-${String(MESES.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      assert.equal(iso, config.VERSION_POLITICAS, `${pagina}: si cambias el texto de las políticas, actualiza VERSION_POLITICAS en config.js`);
    }
  });
});
