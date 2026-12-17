'use strict';
// Límites de peticiones con sus valores normales (los demás archivos de prueba los suben para no estorbar):
// 300 lecturas y 60 escrituras por minuto, 10 ingresos por minuto y 20 cuentas por hora desde la misma conexión.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');

// Sin estas variables el servidor usa los límites normales.
const NORMALES = { LIMITE_PETICIONES: undefined, LIMITE_ESCRITURAS: undefined, LIMITE_INGRESOS: undefined, LIMITE_RECUPERACION: undefined, LIMITE_CUENTAS: undefined };

describe('límites de peticiones', () => {
  let srv;
  const pedir = (metodo, ruta, cuerpo, cabeceras = {}) => fetch(srv.base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...cabeceras },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  // Cada prueba empieza con los contadores en cero: se reinicia el servidor (los contadores viven en memoria).
  const desdeCero = (extra = {}) => srv.reiniciar({ ...NORMALES, ...extra });

  before(async () => { srv = await crearServidor({ env: NORMALES }); });
  after(() => srv && srv.detener());

  test('pasan 280 lecturas seguidas; pasadas las 300 por minuto se corta con 429, con aviso en español y cuánto esperar', async () => {
    await desdeCero();
    const estados = [];
    for (let i = 0; i < 7; i++) estados.push(...await Promise.all(Array.from({ length: 40 }, () => pedir('GET', '/api/category').then((r) => r.status))));
    assert.equal(estados.filter((s) => s === 200).length, 280, 'las primeras 280 pasan');
    const mas = await Promise.all(Array.from({ length: 40 }, () => pedir('GET', '/api/category').then((r) => r.status)));
    assert.ok(mas.includes(429), JSON.stringify(mas.slice(-5)));
    const corte = await pedir('GET', '/api/category');
    assert.equal(corte.status, 429);
    assert.match((await corte.json()).message, /Demasiad/i);
    assert.ok(corte.headers.get('retry-after') || corte.headers.get('ratelimit-reset') || corte.headers.get('ratelimit'), 'dice cuánto esperar');
  });

  test('las páginas y los archivos no se limitan, ni siquiera con las lecturas cortadas', async () => {
    assert.equal((await pedir('GET', '/api/category')).status, 429, 'las lecturas siguen cortadas');
    assert.equal((await pedir('GET', '/shopPortal')).status, 200);
    assert.equal((await pedir('GET', '/css/style.css')).status, 200);
  });

  test('las primeras 60 escrituras por minuto pasan, desde la 61 se corta, y leer sigue permitido', async () => {
    await desdeCero();
    const seguidas = [];
    for (let i = 0; i < 70; i++) seguidas.push((await pedir('POST', '/api/user/logout', {})).status);
    assert.deepEqual(seguidas.slice(0, 60).filter((s) => s !== 200), []);
    assert.deepEqual(seguidas.slice(60).filter((s) => s !== 429), []);
    assert.equal((await pedir('GET', '/api/category')).status, 200);
  });

  test('inventar la cabecera X-Forwarded-For no evita el límite si no hay un proxy de confianza', async () => {
    await desdeCero();
    const falsas = [];
    for (let i = 0; i < 70; i++) falsas.push((await pedir('POST', '/api/user/logout', {}, { 'X-Forwarded-For': `10.0.${i}.${i + 1}` })).status);
    assert.deepEqual(falsas.slice(60).filter((s) => s !== 429), []);
  });

  test('detrás de un proxy de confianza (TRUST_PROXY=1), cada visitante real cuenta aparte', async () => {
    await desdeCero({ TRUST_PROXY: '1' });
    const reales = [];
    for (let i = 0; i < 70; i++) reales.push((await pedir('POST', '/api/user/logout', {}, { 'X-Forwarded-For': `203.0.113.${i + 1}` })).status);
    assert.deepEqual(reales.filter((s) => s !== 200), []);
  });

  test('crear cuentas: los primeros 20 intentos llegan a validarse (400) y desde el 21 se corta con 429', async () => {
    await desdeCero();
    const registros = [];
    for (let i = 0; i < 24; i++) registros.push((await pedir('POST', '/api/user', { nombre: 'x' })).status);
    assert.deepEqual(registros.slice(0, 20).filter((s) => s !== 400), []);
    assert.deepEqual(registros.slice(20).filter((s) => s !== 429), []);
    assert.equal((await pedir('POST', '/api/user/login', { correo_electronico: 'nadie@prueba.test', contrasena: 'x' })).status, 401, 'quien ya tiene cuenta puede seguir ingresando (otro límite)');
  });

  test('ingresar: pasados 10 intentos por minuto se corta con 429', async () => {
    await desdeCero();
    const intentos = [];
    for (let i = 0; i < 14; i++) intentos.push((await pedir('POST', '/api/user/login', { correo_electronico: 'zz@zz.test', contrasena: 'x' })).status);
    assert.deepEqual(intentos.slice(0, 10).filter((s) => s !== 401), []);
    assert.ok(intentos.slice(10).every((s) => s === 429), JSON.stringify(intentos));
  });
});
