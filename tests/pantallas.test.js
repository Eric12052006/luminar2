'use strict';
// Cada pantalla de la tienda abre con la sesión que le corresponde y todos los archivos que usa (scripts, estilos, imágenes) existen.
// Las listas de pantallas se leen de server.js, así una pantalla nueva queda cubierta sin tocar esta prueba.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor } = require('./ayuda/servidor');

const codigo = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
// Pantallas de un bloque `const nombre = { '/ruta': 'archivo.html', ... };` de server.js (con o sin permiso en una lista).
const pantallasDe = (nombre) => {
  const trozo = codigo.split(`const ${nombre} = {`)[1];
  assert.ok(trozo, `no se encontró el bloque ${nombre} en server.js`);
  return [...trozo.split('};')[0].matchAll(/'([^']+)':\s*\[?'([^']+)'/g)].map((m) => m[1].replace(':producto_id', '1'));
};

// Archivos locales que pide una pantalla (scripts, estilos, imágenes, tipografías).
const recursosDe = (html, ruta) => {
  const limpio = html.replace(/<!--[\s\S]*?-->/g, '');
  const urls = new Set([...limpio.matchAll(/(?:src|href)=["']([^"'#]+)["']/g)].map((m) => m[1])
    .filter((u) => !/^(https?:|\/\/|mailto|tel|javascript|data:)/i.test(u)));
  const rutas = [];
  for (const u of urls) {
    const abs = new URL(u, `http://x${ruta}`).pathname;
    if (/\.(js|css|png|jpe?g|svg|woff2?|ico|webp|gif)$/i.test(abs)) rutas.push({ u, abs });
  }
  return rutas;
};

describe('pantallas', () => {
  let srv; let visitante; let cliente; let vendedor; let admin;
  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
    visitante = srv.nueva();
  });
  after(() => srv && srv.detener());

  const grupos = [
    ['públicas', 'publicas', () => visitante],
    ['de la tienda, como cliente', 'tienda', () => cliente],
    ['de la tienda, como vendedora', 'tienda', () => vendedor],
    ['de la tienda, como administrador', 'tienda', () => admin],
    ['de la cuenta del cliente', 'cliente', () => cliente],
    ['del panel, como vendedora', 'panel', () => vendedor],
    ['del panel con permiso, como vendedora (salvo reportes, que no trae de fábrica)', 'panelConPermiso', () => vendedor, (r) => r !== '/panel/reportes'],
    ['del panel, como administrador', 'panel', () => admin],
    ['del panel con permiso, como administrador', 'panelConPermiso', () => admin],
    ['solo del administrador', 'panelAdmin', () => admin],
  ];
  for (const [titulo, bloque, quien, filtro = () => true] of grupos) {
    test(`las pantallas ${titulo} abren y cargan todos sus archivos`, async () => {
      const rutas = pantallasDe(bloque).filter(filtro);
      assert.ok(rutas.length > 0, `el bloque ${bloque} está vacío`);
      const sesion = quien();
      const fallos = [];
      let revisados = 0;
      for (const ruta of rutas) {
        const r = await sesion.f('GET', ruta);
        if (r.s !== 200) { fallos.push(`${ruta} -> pantalla HTTP ${r.s}`); continue; }
        for (const { u, abs } of recursosDe(r.texto, ruta)) {
          const x = await sesion.bytes(abs);
          revisados += 1;
          if (x.s !== 200) fallos.push(`${ruta} -> ${u} (HTTP ${x.s})`);
        }
      }
      assert.deepEqual(fallos, []);
      assert.ok(revisados > 0, 'no se revisó ningún archivo de las pantallas');
    });
  }

  test('hay suficientes pantallas cubiertas (la lectura de server.js no quedó vacía)', () => {
    const total = ['publicas', 'tienda', 'cliente', 'panel', 'panelConPermiso', 'panelAdmin'].reduce((n, b) => n + pantallasDe(b).length, 0);
    assert.ok(total >= 20, `solo se encontraron ${total} pantallas`);
  });

  test('un visitante que pide una pantalla privada va al inicio de sesión, sin ver su contenido', async () => {
    for (const ruta of ['/panel', '/panel/ventas', '/cartCliente', '/indexCliente', '/panel/usuarios']) {
      const r = await visitante.get(ruta);
      assert.equal(r.s, 302, ruta);
      assert.equal(r.cab.get('location'), '/login', ruta);
    }
  });
});

describe('página principal', () => {
  let srv;
  before(async () => { srv = await crearServidor(); });
  after(() => srv && srv.detener());

  test('la dirección principal muestra la tienda a quien no ha iniciado sesión; el ingreso está en /login', async () => {
    const visitante = srv.nueva();
    const inicio = await visitante.get('/');
    assert.equal(inicio.s, 200);
    assert.match(inicio.texto, /shopPortal/, 'enlaza a la tienda');
    assert.doesNotMatch(inicio.texto, /type="password"/, 'no es la pantalla de ingreso');
    const ingreso = await visitante.get('/login');
    assert.equal(ingreso.s, 200);
    assert.match(ingreso.texto, /type="password"/);
    assert.equal((await visitante.get('/index')).s, 200, '/index sigue funcionando');
  });

  test('quien ya tiene sesión y entra por la dirección principal va a su propia página', async () => {
    const { admin, cliente } = await srv.cuentas();
    for (const [sesion, destino] of [[cliente, '/indexCliente'], [admin, '/panel']]) {
      const r = await sesion.get('/');
      assert.equal(r.s, 302);
      assert.equal(r.cab.get('location'), destino);
    }
  });
});
