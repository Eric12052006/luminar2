'use strict';
// Fotos de prendas y de perfil: se guardan en la base de datos (no en archivos del servidor, que en un alojamiento
// como Railway o Netlify se pierden al reiniciar) y se sirven con caché.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor, CUENTAS, RAIZ } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');

// Imágenes mínimas pero con la firma de cada formato.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 7)]);
const CARPETA_IMAGENES = path.join(RAIZ, 'public', 'images');

const formulario = (campos, archivo, { campo = 'imagenes', tipo = 'image/png', nombre = 'foto.png' } = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  if (archivo) f.append(campo, new Blob([archivo], { type: tipo }), nombre);
  return f;
};

describe('fotos guardadas en la base', () => {
  let srv; let admin; let vendedor; let cliente; let categoria;
  const nuevaPrenda = (n, archivo, opciones) => formulario({ nombre_producto: `Prenda de prueba ${n}`, precio: '50000', categoria_id: String(categoria), color: 'Azul', estado: 'activo', stock_tallas: { S: 2, M: 1 } }, archivo, opciones);

  before(async () => {
    srv = await crearServidor({ demo: true });
    ({ admin, vendedor, cliente } = await srv.cuentas());
    categoria = (await admin.get('/api/category')).j[0].categoria_id;
  });
  after(() => srv && srv.detener());

  test('la foto de una prenda nueva se guarda en la base y se sirve con caché', async () => {
    const antes = fs.readdirSync(CARPETA_IMAGENES).sort();
    const r = await admin.f('POST', '/api/product', nuevaPrenda(1, PNG));
    assert.equal(r.s, 201, r.texto);
    assert.match(r.j.imagenes, /^\/imagenes\/\d+$/);
    const publica = srv.nueva(); // sin sesión: las fotos de la tienda son públicas
    const foto = await publica.bytes(r.j.imagenes);
    assert.equal(foto.s, 200);
    assert.equal(foto.cab.get('content-type'), 'image/png');
    assert.deepEqual(foto.datos, PNG);
    assert.match(foto.cab.get('cache-control'), /public.*immutable/);
    assert.equal(foto.cab.get('x-content-type-options'), 'nosniff');
    assert.ok(foto.cab.get('etag'));
    assert.deepEqual(fs.readdirSync(CARPETA_IMAGENES).sort(), antes, 'no debe escribir nada en public/images');
  });

  test('con la misma huella (If-None-Match) responde 304 sin enviar la foto', async () => {
    const r = await admin.f('POST', '/api/product', nuevaPrenda(2, PNG));
    const primera = await srv.nueva().bytes(r.j.imagenes);
    const segunda = await srv.nueva().bytes(r.j.imagenes, { 'If-None-Match': primera.cab.get('etag') });
    assert.equal(segunda.s, 304);
    assert.equal(segunda.datos.length, 0);
  });

  test('cambiar la foto borra la anterior; editar sin foto la conserva', async () => {
    const creada = await admin.f('POST', '/api/product', nuevaPrenda(3, PNG));
    const vieja = creada.j.imagenes;
    const sinCambio = await admin.f('PUT', `/api/product/${creada.j.producto_id}`, formulario({ color: 'Verde' }));
    assert.equal(sinCambio.s, 200, sinCambio.texto);
    assert.equal(sinCambio.j.imagenes, vieja);
    const cambio = await admin.f('PUT', `/api/product/${creada.j.producto_id}`, formulario({}, JPG, { tipo: 'image/jpeg', nombre: 'otra.jpg' }));
    assert.equal(cambio.s, 200, cambio.texto);
    assert.notEqual(cambio.j.imagenes, vieja);
    assert.equal((await srv.nueva().bytes(vieja)).s, 404, 'la foto anterior ya no debe existir');
    const nueva = await srv.nueva().bytes(cambio.j.imagenes);
    assert.equal(nueva.cab.get('content-type'), 'image/jpeg');
    assert.deepEqual(nueva.datos, JPG);
  });

  test('eliminar la prenda borra su foto', async () => {
    const creada = await admin.f('POST', '/api/product', nuevaPrenda(4, PNG));
    assert.equal((await admin.delete(`/api/product/${creada.j.producto_id}`)).s, 200);
    assert.equal((await srv.nueva().bytes(creada.j.imagenes)).s, 404);
  });

  test('rechaza lo que no es una imagen, aunque diga serlo, y no crea la prenda', async () => {
    const cuantas = async () => (await admin.get('/api/product')).j.length;
    const antes = await cuantas();
    const texto = await admin.f('POST', '/api/product', nuevaPrenda(5, Buffer.from('esto es texto, no una imagen')));
    assert.equal(texto.s, 400, texto.texto);
    const svg = await admin.f('POST', '/api/product', nuevaPrenda(6, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), { tipo: 'image/svg+xml', nombre: 'x.svg' }));
    assert.equal(svg.s, 400, svg.texto);
    const falsa = await admin.f('POST', '/api/product', nuevaPrenda(7, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), { tipo: 'image/png', nombre: 'x.png' }));
    assert.equal(falsa.s, 400, 'un SVG que dice ser PNG tampoco pasa');
    assert.equal(await cuantas(), antes);
  });

  test('rechaza las fotos de más de 3 MB con un mensaje claro', async () => {
    const grande = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024 + 10, 1)]);
    const r = await admin.f('POST', '/api/product', nuevaPrenda(8, grande));
    assert.equal(r.s, 400);
    assert.match(r.j.message, /3 MB/);
  });

  test('quien no puede editar productos no puede subir fotos', async () => {
    const r = await cliente.f('POST', '/api/product', nuevaPrenda(9, PNG));
    assert.equal(r.s, 403);
  });

  test('una foto que no existe da 404, y un id raro también (no 500)', async () => {
    for (const id of ['999999', 'abc', '1e3', '-1', '0', '99999999999999999999']) {
      const r = await srv.nueva().bytes(`/imagenes/${id}`);
      assert.equal(r.s, 404, `/imagenes/${id}`);
    }
  });

  test('la foto de perfil también va a la base y reemplaza a la anterior', async () => {
    const id = vendedor.perfil.usuario_id;
    const subir = (archivo, tipo, nombre) => vendedor.f('POST', `/api/user/upload-photo/${id}`, formulario({}, archivo, { campo: 'profilePhoto', tipo, nombre }));
    const uno = await subir(PNG, 'image/png', 'yo.png');
    assert.equal(uno.s, 200, uno.texto);
    const perfil1 = (await vendedor.get(`/api/user/${id}`)).j;
    assert.match(perfil1.imagen_perfil, /^\/imagenes\/\d+$/);
    assert.deepEqual((await srv.nueva().bytes(perfil1.imagen_perfil)).datos, PNG);
    const dos = await subir(JPG, 'image/jpeg', 'yo.jpg');
    assert.equal(dos.s, 200, dos.texto);
    assert.equal((await srv.nueva().bytes(perfil1.imagen_perfil)).s, 404, 'la anterior se borra');
    const texto = await subir(Buffer.from('no soy una imagen'), 'image/png', 'malo.png');
    assert.equal(texto.s, 400);
  });
});

describe('fotos que ya estaban guardadas como archivos', () => {
  const buena = 'a1b2c3d4e5f6a1b2c3d4e5f6.png';
  const perfil = 'b2c3d4e5f6a1b2c3d4e5f6a1.jpg';
  const perdida = 'ffffffffffffffffffffffff.jpg';
  let srv;

  before(async () => {
    fs.writeFileSync(path.join(CARPETA_IMAGENES, buena), PNG);
    fs.writeFileSync(path.join(CARPETA_IMAGENES, perfil), JPG);
    srv = await crearServidor({
      admin: false,
      preparar: async (archivo) => {
        const db = abrir(archivo);
        await db.ejecutar(fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema-original.sql'), 'utf8'));
        await db.correr('UPDATE Productos SET imagenes = ? WHERE producto_id = 1', [`/images/${buena}`]);
        await db.correr('UPDATE Productos SET imagenes = ? WHERE producto_id = 2', [`/images/${perdida}`]);
        await db.correr('UPDATE Usuarios SET imagen_perfil = ? WHERE usuario_id = 1', [`/images/${perfil}`]);
        await db.cerrar();
      },
    });
  });
  after(async () => {
    for (const f of [buena, perfil]) fs.rmSync(path.join(CARPETA_IMAGENES, f), { force: true });
    if (srv) await srv.detener();
  });

  test('al actualizar, las fotos que existen pasan a la base y las demás no se tocan', async () => {
    const admin = await srv.entrar({ correo: 'admin@viejo.test', clave: 'Clave-12345' });
    const p1 = (await admin.get('/api/product/1')).j;
    assert.match(p1.imagenes, /^\/imagenes\/\d+$/);
    assert.deepEqual((await srv.nueva().bytes(p1.imagenes)).datos, PNG);
    const p2 = (await admin.get('/api/product/2')).j;
    assert.equal(p2.imagenes, `/images/${perdida}`, 'si el archivo ya no existe, no se cambia el dato');
    const yo = (await admin.get(`/api/user/${admin.perfil.usuario_id}`)).j;
    assert.match(yo.imagen_perfil, /^\/imagenes\/\d+$/);
    assert.deepEqual((await srv.nueva().bytes(yo.imagen_perfil)).datos, JPG);
    assert.match(srv.salida(), /1 foto.*ya no está/i);
  });
});
