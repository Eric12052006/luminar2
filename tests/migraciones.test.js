'use strict';
// Migraciones versionadas: la base se crea o se actualiza sola al arrancar, una sola vez por cambio.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Sequelize, DataTypes } = require('sequelize');
const { crearServidor, CUENTAS, RAIZ } = require('./ayuda/servidor');
const { abrir, faltantes } = require('./ayuda/base');
const { ejecutar } = require('../utils/migraciones');

const DIR_REAL = path.join(RAIZ, 'migrations');
const nombresReales = () => fs.readdirSync(DIR_REAL).filter((f) => /^\d{3,}-[a-z0-9-]+\.js$/.test(f)).map((f) => f.replace(/\.js$/, '')).sort();

// Las migraciones de ejemplo viven en una carpeta temporal: desde ahí no se resuelve require('sequelize'), así que se da la ruta.
const SEQUELIZE = JSON.stringify(require.resolve('sequelize'));
const carpetaCon = (archivos) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luminar-migraciones-'));
  for (const [nombre, contenido] of Object.entries(archivos)) fs.writeFileSync(path.join(dir, nombre), contenido.replace("require('sequelize')", `require(${SEQUELIZE})`));
  return dir;
};
const enMemoria = () => new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
const sinRuido = () => {};

describe('el ejecutor de migraciones', () => {
  test('aplica en orden las pendientes y las registra', async () => {
    globalThis.__orden = [];
    const dir = carpetaCon({
      '002-dos.js': "exports.up = async () => { globalThis.__orden.push('dos'); };",
      '001-uno.js': "exports.up = async () => { globalThis.__orden.push('uno'); };",
      'LEEME.md': 'no es una migración',
      'borrador.js': "throw new Error('no debe cargarse');",
    });
    const sequelize = enMemoria();
    const aplicadas = await ejecutar({ sequelize, models: {}, dir, log: sinRuido });
    assert.deepEqual(aplicadas, ['001-uno', '002-dos']);
    assert.deepEqual(globalThis.__orden, ['uno', 'dos']);
    const [filas] = await sequelize.query('SELECT nombre FROM Migraciones ORDER BY nombre');
    assert.deepEqual(filas.map((f) => f.nombre), ['001-uno', '002-dos']);
  });

  test('no repite las que ya se aplicaron', async () => {
    globalThis.__orden = [];
    const dir = carpetaCon({ '001-uno.js': "exports.up = async () => { globalThis.__orden.push('uno'); };" });
    const sequelize = enMemoria();
    await ejecutar({ sequelize, models: {}, dir, log: sinRuido });
    const segunda = await ejecutar({ sequelize, models: {}, dir, log: sinRuido });
    assert.deepEqual(segunda, []);
    assert.deepEqual(globalThis.__orden, ['uno']);
  });

  test('una migración que falla detiene todo, dice cuál fue y no queda registrada', async () => {
    globalThis.__orden = [];
    const dir = carpetaCon({
      '001-bien.js': "exports.up = async () => { globalThis.__orden.push('bien'); };",
      '002-mal.js': "exports.up = async () => { throw new Error('no se pudo'); };",
      '003-despues.js': "exports.up = async () => { globalThis.__orden.push('despues'); };",
    });
    const sequelize = enMemoria();
    await assert.rejects(() => ejecutar({ sequelize, models: {}, dir, log: sinRuido }), /002-mal.*no se pudo/s);
    assert.deepEqual(globalThis.__orden, ['bien'], 'la tercera no debe correr');
    const [filas] = await sequelize.query('SELECT nombre FROM Migraciones ORDER BY nombre');
    assert.deepEqual(filas.map((f) => f.nombre), ['001-bien']);
  });

  test('si otra copia del servidor la aplicó al mismo tiempo, sigue sin error', async () => {
    const dir = carpetaCon({
      '001-carrera.js': `exports.up = async ({ sequelize }) => {
        await sequelize.query("INSERT INTO Migraciones (nombre, aplicada_en) VALUES ('001-carrera', datetime('now'))");
        throw new Error('la columna ya existe');
      };`,
    });
    const sequelize = enMemoria();
    const aplicadas = await ejecutar({ sequelize, models: {}, dir, log: sinRuido });
    assert.deepEqual(aplicadas, [], 'no la cuenta como aplicada por esta copia');
  });

  test('los ayudantes agregarColumna y agregarIndice no fallan si ya existen', async () => {
    const dir = carpetaCon({
      '001-tabla.js': `const { DataTypes } = require('sequelize');
        exports.up = async (ctx) => {
          await ctx.sequelize.query('CREATE TABLE cosas (id INTEGER PRIMARY KEY, nombre VARCHAR(20))');
          const primera = await ctx.agregarColumna('cosas', 'extra', { type: DataTypes.STRING(10), allowNull: true });
          const segunda = await ctx.agregarColumna('cosas', 'extra', { type: DataTypes.STRING(10), allowNull: true });
          const a = await ctx.agregarIndice('cosas', ['extra'], { name: 'cosas_extra' });
          const b = await ctx.agregarIndice('cosas', ['extra'], { name: 'cosas_extra' });
          globalThis.__ayudantes = { primera, segunda, a, b, existe: await ctx.tablaExiste('cosas'), noExiste: await ctx.tablaExiste('nada') };
        };`,
    });
    const sequelize = enMemoria();
    await ejecutar({ sequelize, models: {}, dir, log: sinRuido });
    assert.deepEqual(globalThis.__ayudantes, { primera: true, segunda: false, a: true, b: false, existe: true, noExiste: false });
  });
});

describe('al arrancar el servidor', () => {
  let nueva;
  before(async () => { nueva = await crearServidor({ admin: false }); });
  after(() => nueva && nueva.detener());

  test('una base vacía se crea completa y todas las migraciones quedan registradas', async () => {
    await nueva.parar();
    const db = abrir(nueva.archivo);
    try {
      const filas = await db.todas('SELECT nombre FROM Migraciones ORDER BY nombre');
      assert.deepEqual(filas.map((f) => f.nombre), nombresReales());
    } finally { await db.cerrar(); }
    assert.deepEqual(await faltantes(nueva.archivo), []);
    assert.match(nueva.salida(), /Base nueva/);
    assert.doesNotMatch(nueva.salida(), /Migración aplicada/, 'en una base nueva no se corren una por una');
  });
});

describe('una base con el esquema original', () => {
  let vieja;
  const cliente = { correo: 'cliente@viejo.test', clave: 'Clave-12345' };
  const admin = { correo: 'admin@viejo.test', clave: 'Clave-12345' };

  before(async () => {
    vieja = await crearServidor({
      admin: false,
      preparar: async (archivo) => {
        const db = abrir(archivo);
        await db.ejecutar(fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema-original.sql'), 'utf8'));
        await db.cerrar();
      },
    });
  });
  after(() => vieja && vieja.detener());

  test('se actualiza sola al arrancar y avisa de cada migración', () => {
    for (const nombre of nombresReales()) assert.match(vieja.salida(), new RegExp(`Migración aplicada: ${nombre}`));
  });

  test('queda con todas las tablas y columnas que piden los modelos', async () => {
    const copia = path.join(vieja.carpeta, 'copia.sqlite');
    await vieja.parar();
    fs.copyFileSync(vieja.archivo, copia);
    assert.deepEqual(await faltantes(copia), []);
    await vieja.reiniciar();
  });

  test('conserva los datos y reparte el stock de cada prenda entre sus tallas', async () => {
    const a = await vieja.entrar(admin);
    const productos = (await a.get('/api/product')).j;
    assert.equal(productos.length, 3);
    const vestido = productos.find((p) => p.nombre_producto === 'Vestido Original');
    assert.deepEqual(vestido.Variantes.map((v) => [v.talla, v.stock]), [['S', 3], ['M', 3], ['L', 3]]);
    assert.equal(vestido.cantidad_stock, 9);
    const sinTalla = productos.find((p) => p.nombre_producto === 'Blusa Sin Talla');
    assert.deepEqual(sinTalla.Variantes.map((v) => [v.talla, v.stock]), [['', 4]]);
    const pedidos = (await a.get('/api/order')).j;
    assert.equal(pedidos.length, 2);
    assert.equal(pedidos.find((p) => p.codigo_orden === 'ORD-VIEJA-0002').vence_en, null, 'los pedidos viejos no vencen');
  });

  test('sobre esa base se puede registrar, comprar y editar', async () => {
    const a = await vieja.entrar(admin);
    const categoria = (await a.get('/api/category')).j[0].categoria_id;
    const nuevo = await a.post('/api/product', { nombre_producto: 'Prenda Nueva', precio: 80000, categoria_id: categoria, color: 'Azul', estado: 'activo', stock_tallas: { S: 2, M: 1 } });
    assert.equal(nuevo.s, 201, nuevo.texto);
    const c = await vieja.entrar(cliente);
    const pedido = await c.post('/api/order', { direccion_envio: 'Calle 10 # 20-30, Bogotá', clave: 'clave-de-prueba-1', detalles: [{ producto_id: nuevo.j.producto_id, cantidad: 1, talla: 'S' }] });
    assert.equal(pedido.s, 201, pedido.texto);
    const otra = vieja.nueva();
    const registro = await otra.post('/api/user', { nombre: 'Nueva', apellido: 'Persona', correo_electronico: 'nueva@viejo.test', contrasena: 'Clave-12345', telefono: '3000000000', direccion: 'Calle 5 # 6-7', acepta_politicas: true });
    assert.equal(registro.s, 201, registro.texto);
  });

  test('arrancar otra vez no cambia nada', async () => {
    await vieja.reiniciar();
    assert.doesNotMatch(vieja.salida(), /Migración aplicada/);
    assert.match(vieja.salida(), /Luminar listo/);
  });
});
