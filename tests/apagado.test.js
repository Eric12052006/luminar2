'use strict';
// Apagado ordenado: al recibir SIGTERM (un despliegue nuevo, Docker, Railway, Render…) o Ctrl+C, el servidor deja de aceptar
// conexiones, deja terminar las peticiones en curso, cierra la base de datos y sale. Si algo no termina a tiempo, sale igual.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { crearApagado } = require('../utils/apagado');

// Un "proceso" y un "servidor" de mentira, para ver en qué orden se hace cada cosa sin apagar nada de verdad.
function falsoProceso() {
  const oyentes = {};
  return {
    salidas: [],
    on(senal, funcion) { oyentes[senal] = funcion; },
    exit(codigo) { this.salidas.push(codigo); },
    emitir(senal) { return oyentes[senal](); },
    senales: () => Object.keys(oyentes).sort(),
  };
}
const falsoServidor = (orden, { cierra = true } = {}) => ({
  close(devolucion) { orden.push('servidor.close'); if (cierra) setImmediate(devolucion); },
});
const registro = () => ({ mensajes: [], errores: [], log(t) { this.mensajes.push(t); }, error(t) { this.errores.push(t); } });
const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

describe('apagado ordenado', () => {
  test('escucha SIGTERM y SIGINT', () => {
    const proceso = falsoProceso();
    crearApagado({ servidor: falsoServidor([]), cerrarBase: async () => {}, proceso, log: registro() });
    assert.deepEqual(proceso.senales(), ['SIGINT', 'SIGTERM']);
  });

  for (const senal of ['SIGTERM', 'SIGINT']) {
    test(`con ${senal} deja de aceptar peticiones, cierra la base y sale con código 0, en ese orden`, async () => {
      const orden = [];
      const proceso = falsoProceso();
      crearApagado({ servidor: falsoServidor(orden), cerrarBase: async () => { orden.push('base.cerrar'); }, proceso, log: registro() });
      proceso.emitir(senal);
      await esperar(30);
      assert.deepEqual(orden, ['servidor.close', 'base.cerrar']);
      assert.deepEqual(proceso.salidas, [0]);
    });
  }

  test('no cierra la base mientras haya peticiones en curso', async () => {
    const orden = [];
    const proceso = falsoProceso();
    let terminarPeticiones;
    const servidor = { close(devolucion) { orden.push('servidor.close'); terminarPeticiones = devolucion; } };
    crearApagado({ servidor, cerrarBase: async () => { orden.push('base.cerrar'); }, proceso, log: registro(), limiteMs: 5000 });
    proceso.emitir('SIGTERM');
    await esperar(30);
    assert.deepEqual(orden, ['servidor.close'], 'todavía no se cierra la base');
    assert.deepEqual(proceso.salidas, []);
    terminarPeticiones();
    await esperar(30);
    assert.deepEqual(orden, ['servidor.close', 'base.cerrar']);
    assert.deepEqual(proceso.salidas, [0]);
  });

  test('una segunda señal mientras se apaga no repite nada', async () => {
    const orden = [];
    const proceso = falsoProceso();
    crearApagado({ servidor: falsoServidor(orden), cerrarBase: async () => { orden.push('base.cerrar'); }, proceso, log: registro() });
    proceso.emitir('SIGTERM');
    proceso.emitir('SIGINT');
    proceso.emitir('SIGTERM');
    await esperar(30);
    assert.deepEqual(orden, ['servidor.close', 'base.cerrar']);
    assert.deepEqual(proceso.salidas, [0]);
  });

  test('si las peticiones no terminan a tiempo, sale igual con código 1 y lo dice', async () => {
    const orden = [];
    const proceso = falsoProceso();
    const log = registro();
    crearApagado({ servidor: falsoServidor(orden, { cierra: false }), cerrarBase: async () => { orden.push('base.cerrar'); }, proceso, log, limiteMs: 20 });
    proceso.emitir('SIGTERM');
    await esperar(80);
    assert.deepEqual(proceso.salidas, [1]);
    assert.deepEqual(orden, ['servidor.close']);
    assert.match(log.errores.join('\n'), /no terminaron a tiempo/);
  });

  test('si la base no se puede cerrar, sale con código 1 y lo dice', async () => {
    const proceso = falsoProceso();
    const log = registro();
    crearApagado({ servidor: falsoServidor([]), cerrarBase: async () => { throw new Error('la base ya estaba caída'); }, proceso, log });
    proceso.emitir('SIGTERM');
    await esperar(30);
    assert.deepEqual(proceso.salidas, [1]);
    assert.match(log.errores.join('\n'), /la base ya estaba caída/);
  });

  test('avisa por qué se está apagando', async () => {
    const proceso = falsoProceso();
    const log = registro();
    crearApagado({ servidor: falsoServidor([]), cerrarBase: async () => {}, proceso, log });
    proceso.emitir('SIGTERM');
    await esperar(30);
    assert.match(log.mensajes.join('\n'), /SIGTERM/);
  });
});

// Con una señal de verdad. Windows no entrega SIGTERM a los procesos de Node (los cierra a la fuerza), así que esta prueba
// solo corre en Linux y macOS (donde corre la publicación); el resto de las pruebas de arriba corren en todas partes.
describe('apagado ordenado con una señal real', { skip: process.platform === 'win32' && 'Windows no entrega SIGTERM a los procesos de Node' }, () => {
  test('SIGTERM apaga el servidor con orden y código 0', async () => {
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'luminar-apagado-'));
    const puerto = await new Promise((resolver) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolver(port)); });
    });
    const proceso = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      cwd: carpeta,
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
        NODE_ENV: 'development', DB_DIALECT: 'sqlite', DB_STORAGE: path.join(carpeta, 'prueba.sqlite'), PORT: String(puerto),
        JWT_SECRET: 'clave-solo-para-pruebas-automaticas-no-es-un-secreto-0123456789', CORREO_EN_CONSOLA: 'si',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let salida = '';
    proceso.stdout.on('data', (t) => { salida += t; });
    proceso.stderr.on('data', (t) => { salida += t; });
    const terminado = new Promise((resolver) => proceso.once('exit', (codigo, senal) => resolver({ codigo, senal })));
    try {
      const limite = Date.now() + 30000;
      let listo = false;
      while (!listo && Date.now() < limite) {
        try { listo = (await fetch(`http://127.0.0.1:${puerto}/healthz`)).ok; } catch (_) { await esperar(150); }
      }
      assert.ok(listo, `el servidor no arrancó:\n${salida}`);
      proceso.kill('SIGTERM');
      const resultado = await Promise.race([terminado, esperar(15000).then(() => 'tiempo')]);
      assert.notEqual(resultado, 'tiempo', `no se apagó solo:\n${salida}`);
      assert.deepEqual(resultado, { codigo: 0, senal: null }, `salió mal:\n${salida}`);
    } finally {
      if (proceso.exitCode === null) proceso.kill('SIGKILL');
      fs.rmSync(carpeta, { recursive: true, force: true });
    }
  });
});
