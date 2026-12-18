'use strict';
// Varias fotos por prenda, cada una con su color: al elegir un color en la tienda se ven las fotos de ese color.
// La foto principal (campo "imagenes" de la prenda) es siempre la primera de la lista.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// Imágenes distintas entre sí (solo cambia el último byte) para saber cuál es cuál al descargarlas.
const foto = (n) => Buffer.concat([PNG, Buffer.from([n])]);

const formulario = (campos, { principal, fotos = [] } = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  if (principal) f.append('imagenes', new Blob([principal], { type: 'image/png' }), 'principal.png');
  fotos.forEach((b, i) => f.append('fotos', new Blob([b], { type: 'image/png' }), `foto${i}.png`));
  return f;
};

describe('varias fotos por prenda, cada una con su color', () => {
  let srv; let admin; let cliente; let clienteId; let categoria;
  let n = 0;
  const base = (extra = {}) => {
    n += 1;
    return { nombre_producto: `Prenda con fotos ${n}`, precio: '50000', categoria_id: String(categoria), color: 'Rosa,Negro', estado: 'activo', stock_tallas: { M: 3 }, ...extra };
  };
  const crear = (extra, fotos) => admin.f('POST', '/api/product', formulario(base(extra), fotos));
  const editar = (id, campos, fotos) => admin.f('PUT', `/api/product/${id}`, formulario(campos, fotos));
  const leer = async (id) => (await srv.nueva().get(`/api/product/${id}`)).j;
  const descargar = (ruta) => srv.nueva().bytes(ruta);
  const colores = (p) => p.Fotos.map((x) => x.color);
  const imagenesGuardadas = async () => {
    const db = abrir(srv.archivo);
    try { return (await db.todas('SELECT COUNT(*) AS n FROM Imagenes'))[0].n; } finally { await db.cerrar(); }
  };

  before(async () => {
    srv = await crearServidor({ demo: true });
    ({ admin, cliente } = await srv.cuentas());
    clienteId = cliente.perfil.cliente_id;
    categoria = (await admin.get('/api/category')).j[0].categoria_id;
  });
  after(() => srv && srv.detener());

  test('una prenda nueva guarda la foto principal y las demás, cada una con su color y en orden', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro', ''] }, { principal: foto(1), fotos: [foto(2), foto(3)] });
    assert.equal(r.s, 201, r.texto);
    assert.deepEqual(colores(r.j), ['Rosa', 'Negro', null]);
    assert.equal(r.j.imagenes, r.j.Fotos[0].ruta, 'la principal es la primera foto');
    for (const [i, esperada] of [foto(1), foto(2), foto(3)].entries()) {
      const bajada = await descargar(r.j.Fotos[i].ruta);
      assert.equal(bajada.s, 200);
      assert.deepEqual(bajada.datos, esperada);
    }
    assert.ok(r.j.Fotos.every((x) => Number.isInteger(x.foto_id)));
  });

  test('un color solo puede tener una foto: si es otro tono, el nombre lo distingue', async () => {
    // al crear: la principal y otra foto con el mismo color (sin distinguir mayúsculas)
    const repetida = await crear({ imagenes_color: 'Rosa', fotos_colores: ['rosa'] }, { principal: foto(60), fotos: [foto(61)] });
    assert.equal(repetida.s, 400, repetida.texto);
    assert.match(repetida.j.message, /"Rosa" ya tiene una foto.*otro nombre/);
    // con dos tonos de rosa llamados distinto, sí
    const ok = await crear({ color: 'Rosa,Rosa palo', imagenes_color: 'Rosa', fotos_colores: ['Rosa palo'] }, { principal: foto(62), fotos: [foto(63)] });
    assert.equal(ok.s, 201, ok.texto);
    assert.deepEqual(colores(ok.j), ['Rosa', 'Rosa palo']);
    // al editar: sumar una foto de un color que ya tiene, o pasar una foto a un color que ya tiene otra
    const id = ok.j.producto_id;
    const suma = await editar(id, { fotos_colores: ['rosa palo'] }, { fotos: [foto(64)] });
    assert.equal(suma.s, 400, suma.texto);
    assert.match(suma.j.message, /"Rosa palo" ya tiene una foto/);
    const [primera] = ok.j.Fotos;
    const recolor = await editar(id, { fotos_recolorear: { [primera.foto_id]: 'Rosa palo' } });
    assert.equal(recolor.s, 400, recolor.texto);
    assert.match(recolor.j.message, /"Rosa palo" ya tiene una foto/);
    assert.deepEqual(colores(await leer(id)), ['Rosa', 'Rosa palo'], 'un error no cambia nada');
    // las fotos sin color pueden ser varias
    const generales = await editar(id, { fotos_colores: ['', ''] }, { fotos: [foto(65), foto(66)] });
    assert.equal(generales.s, 200, generales.texto);
    assert.deepEqual(colores(generales.j), ['Rosa', 'Rosa palo', null, null]);
  });

  test('la lista de colores de la prenda no repite un color; si son dos tonos, se ponen nombres distintos', async () => {
    const repetido = await crear({ color: 'Rosa, rosa' }, { principal: foto(67) });
    assert.equal(repetido.s, 400, repetido.texto);
    assert.match(repetido.j.message, /"Rosa" está repetido.*otro nombre/);
    const ok = await crear({ color: 'Rosa,Rosa palo' }, { principal: foto(68) });
    assert.equal(ok.s, 201, ok.texto);
    const edita = await editar(ok.j.producto_id, { color: 'Rosa,ROSA' });
    assert.equal(edita.s, 400, edita.texto);
    assert.match(edita.j.message, /está repetido/);
    assert.equal((await leer(ok.j.producto_id)).color, 'Rosa,Rosa palo');
  });

  test('una prenda que ya tenía dos fotos del mismo color no se guarda hasta quitar una o cambiarle el nombre', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(69), fotos: [foto(70)] });
    assert.equal(r.s, 201, r.texto);
    const db = abrir(srv.archivo);
    try { await db.correr('UPDATE FotosProducto SET color = ? WHERE foto_id = ?', ['Rosa', r.j.Fotos[1].foto_id]); } finally { await db.cerrar(); }
    assert.deepEqual(colores(await leer(r.j.producto_id)), ['Rosa', 'Rosa']);
    const precio = await editar(r.j.producto_id, { precio: '51000' });
    assert.equal(precio.s, 400, precio.texto);
    assert.match(precio.j.message, /"Rosa" tiene más de una foto.*quita una o cámbiale el nombre/);
    const toca = await editar(r.j.producto_id, { fotos_recolorear: { [r.j.Fotos[1].foto_id]: 'Rosa' } });
    assert.equal(toca.s, 400, toca.texto);
    assert.notEqual((await leer(r.j.producto_id)).precio, '51000');
    // quitando la repetida, la prenda se vuelve a guardar y queda una sola foto Rosa
    const arreglada = await editar(r.j.producto_id, { precio: '51000', fotos_quitar: [r.j.Fotos[1].foto_id] });
    assert.equal(arreglada.s, 200, arreglada.texto);
    assert.deepEqual(colores(await leer(r.j.producto_id)), ['Rosa']);
  });

  test('cualquiera ve las fotos por color al consultar la prenda, con o sin sesión', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(4), fotos: [foto(5)] });
    const sola = await leer(r.j.producto_id);
    assert.deepEqual(colores(sola), ['Rosa', 'Negro']);
    const lista = (await srv.nueva().get('/api/product')).j.find((p) => p.producto_id === r.j.producto_id);
    assert.deepEqual(colores(lista), ['Rosa', 'Negro']);
  });

  test('el color de una foto no distingue mayúsculas y se guarda como está escrito en la lista de colores', async () => {
    const r = await crear({ fotos_colores: ['negro'] }, { principal: foto(6), fotos: [foto(7)] });
    assert.equal(r.s, 201, r.texto);
    assert.deepEqual(colores(r.j), [null, 'Negro']);
  });

  test('una foto con un color que la prenda no tiene se rechaza y no deja nada guardado', async () => {
    const antes = await imagenesGuardadas();
    const nombre = 'Prenda con color inexistente';
    const r = await crear({ nombre_producto: nombre, fotos_colores: ['Verde'] }, { principal: foto(8), fotos: [foto(9)] });
    assert.equal(r.s, 400);
    assert.match(r.j.message, /Verde/);
    assert.equal(await imagenesGuardadas(), antes, 'no debe quedar ninguna foto suelta');
    assert.ok(!(await srv.nueva().get('/api/product')).j.some((p) => p.nombre_producto === nombre));
  });

  test('una prenda sin lista de colores no admite fotos con color', async () => {
    const r = await crear({ color: '', fotos_colores: ['Rosa'] }, { fotos: [foto(10)] });
    assert.equal(r.s, 400);
    const sinColor = await crear({ color: '' }, { fotos: [foto(11), foto(12)] });
    assert.equal(sinColor.s, 201, sinColor.texto);
    assert.deepEqual(colores(sinColor.j), [null, null]);
  });

  test('la lista de colores de las fotos debe tener un color por cada foto', async () => {
    const r = await crear({ fotos_colores: ['Rosa'] }, { fotos: [foto(13), foto(14)] });
    assert.equal(r.s, 400);
    assert.equal((await crear({ fotos_colores: 'esto no es una lista' }, { fotos: [foto(15)] })).s, 400);
  });

  test('un archivo que no es imagen se rechaza y no deja fotos sueltas', async () => {
    const antes = await imagenesGuardadas();
    const f = formulario(base());
    f.append('fotos', new Blob(['esto es texto, no una imagen'], { type: 'image/png' }), 'falsa.png');
    const r = await admin.f('POST', '/api/product', f);
    assert.equal(r.s, 400);
    assert.equal(await imagenesGuardadas(), antes);
  });

  test('una prenda admite hasta 8 fotos en total', async () => {
    const ocho = await crear({}, { principal: foto(20), fotos: [1, 2, 3, 4, 5, 6, 7].map((i) => foto(20 + i)) });
    assert.equal(ocho.s, 201, ocho.texto);
    assert.equal(ocho.j.Fotos.length, 8);
    const nueve = await crear({}, { principal: foto(40), fotos: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => foto(40 + i)) });
    assert.equal(nueve.s, 400);
    // Editar una prenda que ya tiene 8 tampoco deja pasar a 9.
    const antes = await imagenesGuardadas();
    const mas = await editar(ocho.j.producto_id, {}, { fotos: [foto(60)] });
    assert.equal(mas.s, 400);
    assert.equal(await imagenesGuardadas(), antes);
    assert.equal((await leer(ocho.j.producto_id)).Fotos.length, 8);
  });

  test('al editar, las fotos nuevas se suman a las que ya había', async () => {
    const r = await crear({ imagenes_color: 'Rosa' }, { principal: foto(70) });
    const e = await editar(r.j.producto_id, { fotos_colores: ['Negro', ''] }, { fotos: [foto(71), foto(72)] });
    assert.equal(e.s, 200, e.texto);
    assert.deepEqual(colores(e.j), ['Rosa', 'Negro', null]);
    assert.equal(e.j.imagenes, e.j.Fotos[0].ruta);
    assert.deepEqual((await descargar(e.j.Fotos[2].ruta)).datos, foto(72));
  });

  test('editar sin tocar las fotos las conserva', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(73), fotos: [foto(74)] });
    const e = await admin.put(`/api/product/${r.j.producto_id}`, { precio: 61000 });
    assert.equal(e.s, 200, e.texto);
    assert.deepEqual(e.j.Fotos.map((x) => x.ruta), r.j.Fotos.map((x) => x.ruta));
  });

  test('quitar una foto la borra de verdad; si era la principal, pasa a serlo la siguiente', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro', ''] }, { principal: foto(75), fotos: [foto(76), foto(77)] });
    const [primera, segunda, tercera] = r.j.Fotos;
    const e = await editar(r.j.producto_id, { fotos_quitar: [segunda.foto_id] });
    assert.equal(e.s, 200, e.texto);
    assert.deepEqual(e.j.Fotos.map((x) => x.foto_id), [primera.foto_id, tercera.foto_id]);
    assert.equal((await descargar(segunda.ruta)).s, 404, 'el archivo de la foto quitada ya no existe');
    const e2 = await editar(r.j.producto_id, { fotos_quitar: [primera.foto_id] });
    assert.deepEqual(e2.j.Fotos.map((x) => x.foto_id), [tercera.foto_id]);
    assert.equal(e2.j.imagenes, tercera.ruta);
    assert.equal((await descargar(primera.ruta)).s, 404);
    const e3 = await editar(r.j.producto_id, { fotos_quitar: [tercera.foto_id] });
    assert.deepEqual(e3.j.Fotos, []);
    assert.equal(e3.j.imagenes, null, 'sin fotos, la prenda queda sin foto principal');
  });

  test('no se puede quitar ni cambiar una foto de otra prenda', async () => {
    const mia = await crear({ imagenes_color: 'Rosa' }, { principal: foto(78) });
    const ajena = await crear({ imagenes_color: 'Rosa' }, { principal: foto(79) });
    const idAjena = ajena.j.Fotos[0].foto_id;
    assert.equal((await editar(mia.j.producto_id, { fotos_quitar: [idAjena] })).s, 400);
    assert.equal((await editar(mia.j.producto_id, { fotos_recolorear: { [idAjena]: 'Negro' } })).s, 400);
    assert.equal((await editar(mia.j.producto_id, { foto_principal: idAjena })).s, 400);
    const intacta = await leer(ajena.j.producto_id);
    assert.equal(intacta.Fotos.length, 1);
    assert.equal(intacta.Fotos[0].color, 'Rosa');
    assert.equal((await descargar(ajena.j.Fotos[0].ruta)).s, 200);
  });

  test('se puede cambiar el color de una foto que ya está guardada, solo a un color de la lista', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: [''] }, { principal: foto(80), fotos: [foto(81)] });
    const id = r.j.Fotos[1].foto_id;
    const e = await editar(r.j.producto_id, { fotos_recolorear: { [id]: 'Negro' } });
    assert.equal(e.s, 200, e.texto);
    assert.deepEqual(colores(e.j), ['Rosa', 'Negro']);
    const malo = await editar(r.j.producto_id, { fotos_recolorear: { [id]: 'Verde' } });
    assert.equal(malo.s, 400);
    assert.deepEqual(colores(await leer(r.j.producto_id)), ['Rosa', 'Negro']);
    const sin = await editar(r.j.producto_id, { fotos_recolorear: { [id]: '' } });
    assert.deepEqual(colores(sin.j), ['Rosa', null], 'un color vacío deja la foto para todos los colores');
  });

  test('se puede elegir cuál es la foto principal', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro', ''] }, { principal: foto(82), fotos: [foto(83), foto(84)] });
    const [a, b, c] = r.j.Fotos;
    const e = await editar(r.j.producto_id, { foto_principal: c.foto_id });
    assert.equal(e.s, 200, e.texto);
    assert.deepEqual(e.j.Fotos.map((x) => x.foto_id), [c.foto_id, a.foto_id, b.foto_id]);
    assert.equal(e.j.imagenes, c.ruta);
  });

  test('subir la foto principal de siempre la reemplaza, conserva su color y borra el archivo anterior', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(85), fotos: [foto(86)] });
    const anterior = r.j.Fotos[0];
    const e = await editar(r.j.producto_id, {}, { principal: foto(87) });
    assert.equal(e.s, 200, e.texto);
    assert.equal(e.j.Fotos.length, 2);
    assert.equal(e.j.Fotos[0].color, 'Rosa');
    assert.notEqual(e.j.Fotos[0].ruta, anterior.ruta);
    assert.equal(e.j.imagenes, e.j.Fotos[0].ruta);
    assert.deepEqual((await descargar(e.j.imagenes)).datos, foto(87));
    assert.equal((await descargar(anterior.ruta)).s, 404);
    assert.deepEqual((await descargar(e.j.Fotos[1].ruta)).datos, foto(86), 'las demás fotos no cambian');
  });

  test('no se puede quitar un color de la lista mientras alguna foto lo use', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(88), fotos: [foto(89)] });
    const negra = r.j.Fotos[1];
    const malo = await editar(r.j.producto_id, { color: 'Rosa' });
    assert.equal(malo.s, 400);
    assert.match(malo.j.message, /Negro/);
    assert.equal((await leer(r.j.producto_id)).color, 'Rosa,Negro', 'no cambia nada si se rechaza');
    const bien = await editar(r.j.producto_id, { color: 'Rosa', fotos_quitar: [negra.foto_id] });
    assert.equal(bien.s, 200, bien.texto);
    assert.equal(bien.j.color, 'Rosa');
    assert.deepEqual(colores(bien.j), ['Rosa']);
  });

  test('una prenda con foto principal pero sin filas de fotos (hecha por un script) no pierde esa foto al agregar otra', async () => {
    const r = await crear({ imagenes_color: 'Rosa' }, { principal: foto(110) });
    const original = r.j.Fotos[0].ruta;
    const db = abrir(srv.archivo);
    try { await db.correr('DELETE FROM FotosProducto WHERE producto_id = ?', [r.j.producto_id]); } finally { await db.cerrar(); }
    assert.deepEqual((await leer(r.j.producto_id)).Fotos, [], 'preparación: la prenda quedó sin filas de fotos');
    const e = await editar(r.j.producto_id, { fotos_colores: ['Negro'] }, { fotos: [foto(111)] });
    assert.equal(e.s, 200, e.texto);
    assert.deepEqual(e.j.Fotos.map((x) => x.ruta).slice(0, 1), [original]);
    assert.equal(e.j.Fotos.length, 2);
    assert.equal(e.j.imagenes, original);
    assert.equal((await descargar(original)).s, 200, 'la foto de siempre sigue existiendo');
  });

  test('eliminar la prenda borra todas sus fotos', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(90), fotos: [foto(91)] });
    const rutas = r.j.Fotos.map((x) => x.ruta);
    const antes = await imagenesGuardadas();
    assert.equal((await admin.delete(`/api/product/${r.j.producto_id}`)).s, 200);
    for (const ruta of rutas) assert.equal((await descargar(ruta)).s, 404);
    assert.equal(await imagenesGuardadas(), antes - 2);
    const db = abrir(srv.archivo);
    try { assert.equal((await db.todas('SELECT COUNT(*) AS n FROM FotosProducto WHERE producto_id = ?', [r.j.producto_id]))[0].n, 0); } finally { await db.cerrar(); }
  });

  test('el carrito trae las fotos por color de cada prenda para mostrar la del color elegido', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(92), fotos: [foto(93)] });
    const agregado = await cliente.post('/api/cart/cart', { cliente_id: clienteId, producto_id: r.j.producto_id, cantidad: 1, talla: 'M', color: 'Negro' });
    assert.equal(agregado.s, 201, agregado.texto);
    const fila = (await cliente.get(`/api/cart/cliente/${clienteId}`)).j.find((f) => f.producto_id === r.j.producto_id);
    assert.equal(fila.color, 'Negro');
    assert.deepEqual(fila.Producto.Fotos.map((x) => x.color), ['Rosa', 'Negro']);
    assert.equal(fila.Producto.Fotos[1].ruta, r.j.Fotos[1].ruta);
  });

  test('la lista de deseos también trae las fotos de cada prenda', async () => {
    const r = await crear({ imagenes_color: 'Rosa', fotos_colores: ['Negro'] }, { principal: foto(94), fotos: [foto(95)] });
    const d = await cliente.post('/api/wishlist/List', { cliente_id: clienteId, producto_id: r.j.producto_id });
    assert.equal(d.s, 201, d.texto);
    const fila = (await cliente.get(`/api/wishlist/cliente/${clienteId}`)).j.find((f) => f.producto_id === r.j.producto_id);
    assert.deepEqual(fila.Producto.Fotos.map((x) => x.color), ['Rosa', 'Negro']);
  });

  test('solo el personal con permiso puede subir o cambiar fotos', async () => {
    const f = formulario(base(), { fotos: [foto(96)] });
    assert.ok([401, 403].includes((await cliente.f('POST', '/api/product', f)).s));
    const visitante = await srv.nueva().f('POST', '/api/product', formulario(base(), { fotos: [foto(97)] }));
    assert.ok([401, 403].includes(visitante.s));
    const r = await crear({ imagenes_color: 'Rosa' }, { principal: foto(98) });
    const edicion = await cliente.f('PUT', `/api/product/${r.j.producto_id}`, formulario({ fotos_quitar: [r.j.Fotos[0].foto_id] }));
    assert.ok([401, 403].includes(edicion.s));
    assert.equal((await leer(r.j.producto_id)).Fotos.length, 1);
  });

  test('cambiar solo las fotos queda anotado en la bitácora', async () => {
    const r = await crear({ imagenes_color: 'Rosa' }, { principal: foto(99) });
    await editar(r.j.producto_id, { fotos_colores: ['Negro'] }, { fotos: [foto(100)] });
    const registros = (await admin.get('/api/bitacora?limite=50')).j.registros;
    const mio = registros.find((x) => x.accion === 'producto.editar' && x.entidad_id === r.j.producto_id);
    assert.ok(mio, 'debe haber un registro de la edición');
    assert.match(mio.resumen, /fotos/i);
  });
});

describe('las prendas que ya existían antes de las fotos por color', () => {
  let vieja;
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

  test('su foto de siempre pasa a ser la primera foto de la lista; si la prenda tiene un solo color, la foto toma ese color', async () => {
    assert.match(vieja.salida(), /Migración aplicada: 015-/);
    const a = await vieja.entrar(admin);
    const productos = (await a.get('/api/product')).j;
    const vestido = productos.find((p) => p.nombre_producto === 'Vestido Original');
    assert.equal(vestido.imagenes, '/images/demo-vestido-aurora.svg');
    assert.deepEqual(vestido.Fotos.map((x) => [x.ruta, x.color]), [['/images/demo-vestido-aurora.svg', 'Rojo']]);
    const agotada = productos.find((p) => p.nombre_producto === 'Blusa Agotada');
    assert.deepEqual(agotada.Fotos, [], 'una prenda sin foto sigue sin foto');
  });

  test('sobre esa base se puede agregar otra foto con color', async () => {
    const a = await vieja.entrar(admin);
    const id = (await a.get('/api/product')).j.find((p) => p.nombre_producto === 'Vestido Original').producto_id;
    const r = await a.f('PUT', `/api/product/${id}`, formulario({ color: 'Rojo,Azul', fotos_colores: ['Azul'] }, { fotos: [foto(101)] }));
    assert.equal(r.s, 200, r.texto);
    assert.deepEqual(r.j.Fotos.map((x) => x.color), ['Rojo', 'Azul']);
  });
});
