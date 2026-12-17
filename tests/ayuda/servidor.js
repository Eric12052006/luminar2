'use strict';
// Levanta el servidor de la tienda en un proceso aparte, con una base SQLite temporal y un puerto libre.
// Cada prueba tiene su propio servidor y su propia base: no dependen unas de otras ni de un .env.

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Sesion } = require('./sesion');

const RAIZ = path.join(__dirname, '..', '..');

// Cuentas inventadas que solo existen en la base temporal.
const CUENTAS = {
  admin: { correo: 'admin@prueba.test', clave: 'Clave-Admin-12345' },
  vendedor: { correo: 'vend@prueba.test', clave: 'Clave-12345' },
  cliente: { correo: 'cli1@prueba.test', clave: 'Clave-12345' },
};

// Del entorno de quien corre las pruebas solo se heredan las variables que Node necesita para funcionar.
// Así un .env o claves reales del equipo nunca llegan al servidor de prueba (ni se envía un correo de verdad).
const HEREDADAS = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL'];

function puertoLibre() {
  return new Promise((resolver, rechazar) => {
    const servidor = net.createServer();
    servidor.on('error', rechazar);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address();
      servidor.close(() => resolver(port));
    });
  });
}

function entornoDe(archivo, puerto, extra) {
  const env = {};
  for (const clave of HEREDADAS) if (process.env[clave] !== undefined) env[clave] = process.env[clave];
  Object.assign(env, {
    NODE_ENV: 'development',
    DB_DIALECT: 'sqlite',
    DB_STORAGE: archivo,
    PORT: String(puerto),
    ADMIN_EMAIL: CUENTAS.admin.correo,
    ADMIN_PASSWORD: CUENTAS.admin.clave,
    CORREO_EN_CONSOLA: 'si',
    // Clave fija solo para pruebas: así una sesión sigue valiendo después de reiniciar el servidor, como en una instalación real.
    JWT_SECRET: 'clave-solo-para-pruebas-automaticas-no-es-un-secreto-0123456789',
    // Sin límites que estorben. La prueba de límites los vuelve a poner con sus valores normales (cadena vacía).
    LIMITE_PETICIONES: '1000000',
    LIMITE_ESCRITURAS: '1000000',
    LIMITE_INGRESOS: '1000000',
    LIMITE_RECUPERACION: '1000000',
    LIMITE_CUENTAS: '1000000',
  }, extra);
  for (const clave of Object.keys(env)) if (env[clave] === undefined) delete env[clave];
  return env;
}

// Crea (sin arrancarlo todavía) un servidor de prueba.
//   admin: crea la cuenta del administrador antes de arrancar (por defecto sí).
//   demo: llena la base con las prendas y pedidos de ejemplo del script de datos inventados.
//   preparar(archivo): se ejecuta antes de arrancar, para dejar una base ya hecha (por ejemplo, una antigua).
//   env: variables de entorno extra para el servidor.
async function crearServidor({ admin = true, demo = false, preparar, env = {} } = {}) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'luminar-prueba-'));
  const archivo = path.join(carpeta, 'prueba.sqlite');
  const puerto = await puertoLibre();
  const estado = { proceso: null, salida: '', env: { ...env } };

  // Corre un script del proyecto contra la base de este servidor y devuelve { status, stdout, stderr }.
  const ejecutar = (script, args = []) => spawnSync(process.execPath, [path.join(RAIZ, script), ...args], {
    cwd: carpeta, // sin .env a la vista
    env: entornoDe(archivo, puerto, estado.env),
    encoding: 'utf8',
    timeout: 120000,
  });
  const correr = (script) => {
    const r = ejecutar(script);
    if (r.status !== 0) throw new Error(`${script} falló:\n${r.stdout}\n${r.stderr}`);
  };

  const parar = () => new Promise((resolver) => {
    const proceso = estado.proceso;
    if (!proceso || proceso.exitCode !== null) { estado.proceso = null; return resolver(); }
    proceso.once('exit', () => { estado.proceso = null; resolver(); });
    proceso.kill();
  });

  const arrancar = async (extra = {}) => {
    estado.env = { ...estado.env, ...extra };
    estado.salida = '';
    const proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], {
      cwd: carpeta,
      env: entornoDe(archivo, puerto, estado.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    estado.proceso = proceso;
    const guardar = (trozo) => { estado.salida += trozo.toString(); };
    proceso.stdout.on('data', guardar);
    proceso.stderr.on('data', guardar);
    let terminado = false;
    proceso.once('exit', () => { terminado = true; });
    const limite = Date.now() + 40000;
    while (Date.now() < limite) {
      if (terminado) throw new Error(`El servidor se cerró al arrancar:\n${estado.salida}`);
      try {
        const r = await fetch(`http://127.0.0.1:${puerto}/healthz`);
        if (r.ok) return;
      } catch (_) { /* todavía no escucha */ }
      await new Promise((resolver) => setTimeout(resolver, 150));
    }
    await parar();
    throw new Error(`El servidor no respondió a tiempo:\n${estado.salida}`);
  };

  if (preparar) await preparar(archivo);
  if (demo) correr('scripts/seed-demo.js');
  else if (admin) correr('scripts/crear-admin.js');
  await arrancar();

  const servidor = {
    puerto,
    carpeta,
    archivo,
    base: `http://127.0.0.1:${puerto}`,
    salida: () => estado.salida,
    nueva: () => new Sesion(servidor.base),
    ejecutar,
    // Para una persona con sesión abierta: const s = await srv.entrar(CUENTAS.admin)
    async entrar(cuenta) {
      const s = servidor.nueva();
      const r = await s.entrar(cuenta);
      if (r.s !== 200) throw new Error(`No se pudo entrar como ${cuenta.correo}: ${r.s} ${r.texto}`);
      return s;
    },
    // Apaga el servidor y lo vuelve a encender con la misma base. `extra` cambia variables de entorno.
    async reiniciar(extra = {}) { await parar(); await arrancar(extra); },
    // Espera a que aparezca un texto en lo que imprime el servidor (por ejemplo, un correo en la consola).
    async esperarSalida(patron, ms = 4000) {
      const limite = Date.now() + ms;
      while (Date.now() < limite) {
        const m = patron.exec(estado.salida);
        if (m) return m;
        await new Promise((resolver) => setTimeout(resolver, 50));
      }
      throw new Error(`No apareció ${patron} en la salida del servidor:\n${estado.salida}`);
    },
    // Crea una vendedora y una clienta, y devuelve las tres sesiones ya abiertas.
    async cuentas() {
      const admin = await servidor.entrar(CUENTAS.admin);
      const v = await admin.post('/api/user', { nombre: 'Vendedora', apellido: 'Prueba', correo_electronico: CUENTAS.vendedor.correo, contrasena: CUENTAS.vendedor.clave, rol_id: 2 });
      if (v.s !== 201) throw new Error(`No se creó la vendedora: ${v.s} ${v.texto}`);
      const cliente = servidor.nueva();
      const c = await cliente.post('/api/user', { nombre: 'Camila', apellido: 'Cliente', correo_electronico: CUENTAS.cliente.correo, contrasena: CUENTAS.cliente.clave, telefono: '3001112233', direccion: 'Calle 1 # 2-3, Bogotá', acepta_politicas: true });
      if (c.s !== 201) throw new Error(`No se creó la clienta: ${c.s} ${c.texto}`);
      cliente.perfil = c.j;
      return { admin, vendedor: await servidor.entrar(CUENTAS.vendedor), cliente };
    },
    async detener() {
      await parar();
      try { fs.rmSync(carpeta, { recursive: true, force: true }); } catch (_) { /* Windows puede tardar en soltar el archivo */ }
    },
    // Apaga el servidor pero deja la base para mirarla (la carpeta se borra con limpiar()).
    parar,
    limpiar() {
      try { fs.rmSync(carpeta, { recursive: true, force: true }); } catch (_) { /* nada que hacer */ }
    },
  };
  return servidor;
}

module.exports = { crearServidor, CUENTAS, RAIZ };
