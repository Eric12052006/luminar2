'use strict';
// Direcciones guardadas: cada cliente guarda hasta 10 direcciones de envío, marca una como principal y la elige al comprar.
// El pedido copia el texto de la dirección (así no cambia si la dirección se edita o se borra después).

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Sequelize } = require('sequelize');
const { crearServidor } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const { validar, textoDeEnvio, MAXIMO, LIMITES } = require('../utils/direcciones');
const { ejecutar } = require('../utils/migraciones');
const initModels = require('../models/init-models');

const valida = (extra = {}) => ({
  etiqueta: 'Casa', destinatario: 'Camila Cliente', telefono: '3001112233', direccion: 'Calle 1 # 2-3', complemento: 'Apto 402',
  ciudad: 'Bogotá', departamento: 'Cundinamarca', codigo_postal: '110111', indicaciones: 'Dejar con la portería', ...extra,
});

describe('validar una dirección', () => {
  test('acepta una dirección completa y le quita los espacios sobrantes', () => {
    const r = validar(valida({ etiqueta: '  Casa  ', ciudad: ' Bogotá ' }));
    assert.equal(r.error, undefined);
    assert.deepEqual(r.datos, valida());
  });

  test('lo opcional vacío o ausente queda en null', () => {
    const r = validar({ etiqueta: 'Casa', destinatario: 'Ana Gómez', telefono: '3001112233', direccion: 'Calle 1 # 2-3', ciudad: 'Cali', complemento: '   ', departamento: null });
    assert.equal(r.error, undefined);
    assert.deepEqual(r.datos, { etiqueta: 'Casa', destinatario: 'Ana Gómez', telefono: '3001112233', direccion: 'Calle 1 # 2-3', complemento: null, ciudad: 'Cali', departamento: null, codigo_postal: null, indicaciones: null });
  });

  test('pide lo obligatorio y dice cuál campo falta', () => {
    for (const campo of ['etiqueta', 'destinatario', 'telefono', 'direccion', 'ciudad']) {
      for (const vacio of ['', '   ', undefined, null]) {
        const r = validar(valida({ [campo]: vacio }));
        assert.equal(r.campo, campo, `${campo}=${JSON.stringify(vacio)}`);
        assert.ok(r.error, `${campo}: hay un mensaje`);
        assert.equal(r.datos, undefined);
      }
    }
  });

  test('un dato que no es texto no pasa, ni se vuelve texto por la fuerza', () => {
    for (const campo of Object.keys(LIMITES)) {
      for (const raro of [123, true, {}, [], ['Calle 1']]) {
        const r = validar(valida({ [campo]: raro }));
        assert.equal(r.campo, campo, `${campo}=${JSON.stringify(raro)}`);
      }
    }
  });

  test('respeta el máximo de cada campo (justo en el máximo pasa, uno más no)', () => {
    for (const campo of ['etiqueta', 'destinatario', 'direccion', 'complemento', 'ciudad', 'departamento', 'indicaciones']) {
      assert.equal(validar(valida({ [campo]: 'x'.repeat(LIMITES[campo]) })).error, undefined, `${campo} en el máximo`);
      const r = validar(valida({ [campo]: 'x'.repeat(LIMITES[campo] + 1) }));
      assert.equal(r.campo, campo, `${campo} pasado del máximo`);
      assert.match(r.error, /máximo/);
    }
  });

  test('la dirección necesita al menos 5 caracteres', () => {
    assert.equal(validar(valida({ direccion: 'Cll 1' })).error, undefined);
    assert.equal(validar(valida({ direccion: 'Cll 1'.slice(0, 4) })).campo, 'direccion');
  });

  test('el teléfono admite espacios, guiones, paréntesis y +, y pide entre 7 y 15 números', () => {
    for (const bueno of ['3001112233', '+57 300 111 2233', '(601) 555-1234', '1234567', '123456789012345']) {
      assert.equal(validar(valida({ telefono: bueno })).error, undefined, bueno);
    }
    for (const malo of ['abc', '300-ABC-2233', '123456', '1234567890123456', '3001112233;', '++573001112233', '1234567'.padEnd(21, '1')]) {
      assert.equal(validar(valida({ telefono: malo })).campo, 'telefono', malo);
    }
  });

  test('el código postal admite letras, números, espacio y guion', () => {
    for (const bueno of ['110111', 'W1A 1AA', '1100-11']) assert.equal(validar(valida({ codigo_postal: bueno })).error, undefined, bueno);
    for (const malo of ['12', '11011!', '12345678901', '<b>1</b>']) assert.equal(validar(valida({ codigo_postal: malo })).campo, 'codigo_postal', malo);
  });

  test('es_principal solo puede ser verdadero o falso', () => {
    assert.equal(validar(valida({ es_principal: true })).datos.es_principal, true);
    assert.equal(validar(valida({ es_principal: false })).datos.es_principal, false);
    assert.equal('es_principal' in validar(valida()).datos, false);
    for (const raro of ['si', 'true', 1, 0, {}, []]) assert.equal(validar(valida({ es_principal: raro })).campo, 'es_principal', JSON.stringify(raro));
  });

  test('al editar solo se revisa lo que llega y no se puede cambiar de dueño', () => {
    assert.deepEqual(validar({ ciudad: 'Medellín' }, { parcial: true }).datos, { ciudad: 'Medellín' });
    assert.deepEqual(validar({}, { parcial: true }).datos, {});
    assert.deepEqual(validar({ cliente_id: 9, direccion_id: 4, creado_en: '2020-01-01', ciudad: 'Cali' }, { parcial: true }).datos, { ciudad: 'Cali' });
    assert.deepEqual(validar({ indicaciones: '' }, { parcial: true }).datos, { indicaciones: null });
    // Un dato obligatorio no puede quedar vacío ni borrarse con null.
    assert.equal(validar({ ciudad: '' }, { parcial: true }).campo, 'ciudad');
    assert.equal(validar({ ciudad: null }, { parcial: true }).campo, 'ciudad');
    assert.equal(validar({ telefono: 'abc' }, { parcial: true }).campo, 'telefono');
  });
});

describe('el texto que se copia al pedido', () => {
  test('una línea con quién recibe, el teléfono, el lugar y las indicaciones', () => {
    assert.equal(textoDeEnvio(valida()), 'Camila Cliente · Tel. 3001112233 · Calle 1 # 2-3, Apto 402 · Bogotá, Cundinamarca 110111 · Indicaciones: Dejar con la portería');
  });

  test('omite lo que no se llenó', () => {
    const minima = { destinatario: 'Ana Gómez', telefono: '3001112233', direccion: 'Calle 1 # 2-3', ciudad: 'Cali', complemento: null, departamento: null, codigo_postal: null, indicaciones: null };
    assert.equal(textoDeEnvio(minima), 'Ana Gómez · Tel. 3001112233 · Calle 1 # 2-3 · Cali');
  });
});

describe('direcciones guardadas', () => {
  let srv; let admin; let vendedor; let producto; let n = 0; let pedidos = 0;
  const formulario = (campos) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    return f;
  };
  const principales = (lista) => lista.filter((d) => d.es_principal).map((d) => d.etiqueta);
  const etiquetas = (lista) => lista.map((d) => d.etiqueta);

  // Cada prueba usa clientas nuevas para no depender de lo que dejaron las demás.
  async function nuevaClienta() {
    n += 1;
    const sesion = srv.nueva();
    const r = await sesion.post('/api/user', { nombre: 'Clienta', apellido: `Numero${n}`, correo_electronico: `clienta${n}@prueba.test`, contrasena: 'Clave-12345-prueba', telefono: '3001112233', direccion: 'Calle 9 # 8-7', acepta_politicas: true });
    assert.equal(r.s, 201, r.texto);
    assert.ok(Number.isInteger(r.j.cliente_id) && Number.isInteger(r.j.usuario_id), 'el registro devuelve sus identificadores');
    return { sesion, clienteId: r.j.cliente_id, usuarioId: r.j.usuario_id };
  }
  const guardar = async (c, extra) => {
    const r = await c.sesion.post('/api/direccion', valida(extra));
    assert.equal(r.s, 201, r.texto);
    return r.j;
  };
  const comprar = (sesion, extra = {}) => {
    pedidos += 1;
    return sesion.post('/api/order', { detalles: [{ producto_id: producto, cantidad: 1 }], clave: `clave-direccion-${pedidos}-prueba`, ...extra });
  };
  const filas = async (sql, params = []) => { const db = abrir(srv.archivo); try { return await db.todas(sql, params); } finally { await db.cerrar(); } };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor } = await srv.cuentas());
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Direcciones de prueba' })).j.categoria_id;
    const p = await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda de direcciones', precio: '20000', categoria_id: String(categoria), color: 'Negro', estado: 'activo', stock_tallas: { M: 100 } }));
    producto = p.j.producto_id;
  });
  after(() => srv && srv.detener());

  test('sin sesión no se ven ni se guardan direcciones', async () => {
    const anonimo = srv.nueva();
    assert.equal((await anonimo.get('/api/direccion')).s, 401);
    assert.equal((await anonimo.post('/api/direccion', valida())).s, 401);
  });

  test('la primera dirección queda como principal aunque no se pida; la segunda no', async () => {
    const c = await nuevaClienta();
    const primera = await guardar(c, { etiqueta: 'Casa' });
    assert.equal(primera.es_principal, true);
    assert.equal(primera.cliente_id, c.clienteId);
    const segunda = await guardar(c, { etiqueta: 'Trabajo' });
    assert.equal(segunda.es_principal, false);
  });

  test('marcar otra como principal le quita la marca a la anterior: siempre hay una sola', async () => {
    const c = await nuevaClienta();
    const casa = await guardar(c, { etiqueta: 'Casa' });
    const trabajo = await guardar(c, { etiqueta: 'Trabajo', es_principal: true });
    assert.equal(trabajo.es_principal, true);
    assert.deepEqual(principales((await c.sesion.get('/api/direccion')).j), ['Trabajo']);
    const r = await c.sesion.put(`/api/direccion/${casa.direccion_id}`, { es_principal: true });
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.es_principal, true);
    assert.deepEqual(principales((await c.sesion.get('/api/direccion')).j), ['Casa']);
  });

  test('la lista trae la principal primero y las demás de la más antigua a la más reciente', async () => {
    const c = await nuevaClienta();
    for (const etiqueta of ['Casa', 'Trabajo', 'Finca']) await guardar(c, { etiqueta });
    await guardar(c, { etiqueta: 'Oficina', es_principal: true });
    const r = await c.sesion.get('/api/direccion');
    assert.equal(r.s, 200);
    assert.deepEqual(etiquetas(r.j), ['Oficina', 'Casa', 'Trabajo', 'Finca']);
    assert.equal(typeof r.j[0].es_principal, 'boolean');
  });

  test('rechaza datos mal formados diciendo cuál campo falla, y no guarda nada', async () => {
    const c = await nuevaClienta();
    for (const [mal, campo] of [[{ telefono: 'abc' }, 'telefono'], [{ direccion: '' }, 'direccion'], [{ ciudad: ['Bogotá'] }, 'ciudad'], [{ destinatario: undefined }, 'destinatario'], [{ es_principal: 'si' }, 'es_principal']]) {
      const r = await c.sesion.post('/api/direccion', valida(mal));
      assert.equal(r.s, 400, `${campo}: ${r.texto}`);
      assert.equal(r.j.campo, campo);
      assert.ok(r.j.message);
    }
    assert.deepEqual((await c.sesion.get('/api/direccion')).j, []);
  });

  test('el cuerpo no puede cambiar de dueño: cliente_id y direccion_id se ignoran', async () => {
    const a = await nuevaClienta();
    const b = await nuevaClienta();
    const r = await a.sesion.post('/api/direccion', { ...valida(), cliente_id: b.clienteId, direccion_id: 999999 });
    assert.equal(r.s, 201, r.texto);
    assert.equal(r.j.cliente_id, a.clienteId);
    assert.notEqual(r.j.direccion_id, 999999);
    assert.deepEqual((await b.sesion.get('/api/direccion')).j, []);
    const e = await a.sesion.put(`/api/direccion/${r.j.direccion_id}`, { cliente_id: b.clienteId, ciudad: 'Cali' });
    assert.equal(e.s, 200, e.texto);
    assert.equal(e.j.cliente_id, a.clienteId);
    assert.equal(e.j.ciudad, 'Cali');
    assert.deepEqual((await b.sesion.get('/api/direccion')).j, []);
  });

  test('un cliente no ve, edita ni borra las direcciones de otro', async () => {
    const a = await nuevaClienta();
    const b = await nuevaClienta();
    const d = await guardar(a);
    assert.deepEqual((await b.sesion.get('/api/direccion')).j, []);
    assert.equal((await b.sesion.get(`/api/direccion?cliente_id=${a.clienteId}`)).s, 403);
    assert.equal((await b.sesion.put(`/api/direccion/${d.direccion_id}`, { ciudad: 'Cali' })).s, 403);
    assert.equal((await b.sesion.put(`/api/direccion/${d.direccion_id}`, { es_principal: true })).s, 403);
    assert.equal((await b.sesion.delete(`/api/direccion/${d.direccion_id}`)).s, 403);
    const intacta = (await a.sesion.get('/api/direccion')).j;
    assert.equal(intacta.length, 1);
    assert.equal(intacta[0].ciudad, 'Bogotá');
  });

  test('el personal con permiso sobre clientes las lee indicando el cliente, pero no las crea, cambia ni borra', async () => {
    const a = await nuevaClienta();
    const d = await guardar(a);
    for (const personal of [vendedor, admin]) {
      const lista = await personal.get(`/api/direccion?cliente_id=${a.clienteId}`);
      assert.equal(lista.s, 200, lista.texto);
      assert.equal(lista.j.length, 1);
      assert.equal((await personal.get('/api/direccion')).s, 400, 'sin decir de quién');
      assert.equal((await personal.get('/api/direccion?cliente_id=abc')).s, 400);
      assert.equal((await personal.post('/api/direccion', { ...valida(), cliente_id: a.clienteId })).s, 403);
      assert.equal((await personal.put(`/api/direccion/${d.direccion_id}`, { ciudad: 'Cali' })).s, 403);
      assert.equal((await personal.delete(`/api/direccion/${d.direccion_id}`)).s, 403);
    }
    const intacta = (await a.sesion.get('/api/direccion')).j;
    assert.equal(intacta.length, 1);
    assert.equal(intacta[0].ciudad, 'Bogotá');
  });

  test('quien no tiene permiso sobre clientes ni ventas no las ve', async () => {
    const a = await nuevaClienta();
    await guardar(a);
    const r = await admin.post('/api/user', { nombre: 'Solo', apellido: 'Inventario', correo_electronico: 'inventario@prueba.test', contrasena: 'Clave-12345-prueba', rol_id: 2, permisos: ['productos.ver'] });
    assert.equal(r.s, 201, r.texto);
    const sesion = await srv.entrar({ correo: 'inventario@prueba.test', clave: 'Clave-12345-prueba' });
    assert.equal((await sesion.get(`/api/direccion?cliente_id=${a.clienteId}`)).s, 403);
  });

  test('editar cambia solo lo que se manda; un dato obligatorio no puede quedar vacío', async () => {
    const c = await nuevaClienta();
    const d = await guardar(c);
    const r = await c.sesion.put(`/api/direccion/${d.direccion_id}`, { ciudad: 'Medellín', indicaciones: '' });
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.ciudad, 'Medellín');
    assert.equal(r.j.indicaciones, null);
    assert.equal(r.j.direccion, 'Calle 1 # 2-3');
    assert.equal(r.j.destinatario, 'Camila Cliente');
    const vacia = await c.sesion.put(`/api/direccion/${d.direccion_id}`, { ciudad: '' });
    assert.equal(vacia.s, 400);
    assert.equal(vacia.j.campo, 'ciudad');
    assert.equal((await c.sesion.put(`/api/direccion/${d.direccion_id}`, {})).s, 400, 'sin nada que cambiar');
    assert.equal((await c.sesion.put('/api/direccion/99999999', { ciudad: 'Cali' })).s, 404);
    assert.equal((await c.sesion.get('/api/direccion')).j[0].ciudad, 'Medellín');
  });

  test('a la principal no se le quita la marca: se elige otra como principal', async () => {
    const c = await nuevaClienta();
    const casa = await guardar(c, { etiqueta: 'Casa' });
    const trabajo = await guardar(c, { etiqueta: 'Trabajo' });
    assert.equal((await c.sesion.put(`/api/direccion/${casa.direccion_id}`, { es_principal: false })).s, 400);
    assert.deepEqual(principales((await c.sesion.get('/api/direccion')).j), ['Casa']);
    // Decir "no es principal" de una que ya no lo es no cambia nada.
    assert.equal((await c.sesion.put(`/api/direccion/${trabajo.direccion_id}`, { es_principal: false })).s, 200);
    assert.deepEqual(principales((await c.sesion.get('/api/direccion')).j), ['Casa']);
  });

  test('al borrar la principal, la marca pasa a la más antigua que queda', async () => {
    const c = await nuevaClienta();
    const casa = await guardar(c, { etiqueta: 'Casa' });
    const trabajo = await guardar(c, { etiqueta: 'Trabajo' });
    const finca = await guardar(c, { etiqueta: 'Finca' });
    assert.equal((await c.sesion.delete(`/api/direccion/${casa.direccion_id}`)).s, 200);
    let lista = (await c.sesion.get('/api/direccion')).j;
    assert.deepEqual(etiquetas(lista), ['Trabajo', 'Finca']);
    assert.deepEqual(principales(lista), ['Trabajo']);
    // Borrar una que no es la principal no mueve la marca.
    assert.equal((await c.sesion.delete(`/api/direccion/${finca.direccion_id}`)).s, 200);
    lista = (await c.sesion.get('/api/direccion')).j;
    assert.deepEqual(principales(lista), ['Trabajo']);
    assert.equal((await c.sesion.delete(`/api/direccion/${trabajo.direccion_id}`)).s, 200);
    assert.deepEqual((await c.sesion.get('/api/direccion')).j, []);
    assert.equal((await c.sesion.delete(`/api/direccion/${trabajo.direccion_id}`)).s, 404, 'ya no existe');
  });

  test('guarda hasta 10 direcciones; la siguiente se rechaza con un mensaje claro', async () => {
    assert.equal(MAXIMO, 10);
    const c = await nuevaClienta();
    for (let i = 1; i <= MAXIMO; i += 1) await guardar(c, { etiqueta: `Lugar ${i}` });
    const de_mas = await c.sesion.post('/api/direccion', valida({ etiqueta: 'Una más' }));
    assert.equal(de_mas.s, 409, de_mas.texto);
    assert.match(de_mas.j.message, /10/);
    assert.equal((await c.sesion.get('/api/direccion')).j.length, MAXIMO);
    // Al borrar una vuelve a haber lugar.
    const [primera] = (await c.sesion.get('/api/direccion')).j;
    assert.equal((await c.sesion.delete(`/api/direccion/${primera.direccion_id}`)).s, 200);
    assert.equal((await c.sesion.post('/api/direccion', valida({ etiqueta: 'Una más' }))).s, 201);
  });

  test('muchos envíos a la vez no pasan el máximo ni dejan dos principales', async () => {
    const c = await nuevaClienta();
    const respuestas = await Promise.all(Array.from({ length: 12 }, (_, i) => c.sesion.post('/api/direccion', valida({ etiqueta: `Casa ${i}` }))));
    assert.equal(respuestas.filter((r) => r.s === 201).length, MAXIMO, respuestas.map((r) => r.s).join(','));
    assert.equal(respuestas.filter((r) => r.s === 409).length, 2);
    const lista = (await c.sesion.get('/api/direccion')).j;
    assert.equal(lista.length, MAXIMO);
    assert.equal(principales(lista).length, 1);
  });

  test('un pedido con una dirección guardada copia su texto y no cambia si la dirección se edita o se borra', async () => {
    const c = await nuevaClienta();
    const d = await guardar(c);
    const r = await comprar(c.sesion, { direccion_id: d.direccion_id });
    assert.equal(r.s, 201, r.texto);
    const esperado = 'Camila Cliente · Tel. 3001112233 · Calle 1 # 2-3, Apto 402 · Bogotá, Cundinamarca 110111 · Indicaciones: Dejar con la portería';
    assert.equal(r.j.direccion_envio, esperado);
    assert.equal((await c.sesion.put(`/api/direccion/${d.direccion_id}`, { direccion: 'Carrera 7 # 1-1' })).s, 200);
    assert.equal((await c.sesion.delete(`/api/direccion/${d.direccion_id}`)).s, 200);
    const [fila] = await filas('SELECT direccion_envio FROM Ordenes WHERE orden_id = ?', [r.j.orden_id]);
    assert.equal(fila.direccion_envio, esperado);
  });

  test('si llegan una dirección guardada y un texto escrito, manda la guardada', async () => {
    const c = await nuevaClienta();
    const d = await guardar(c);
    const r = await comprar(c.sesion, { direccion_id: d.direccion_id, direccion_envio: 'Otra calle muy distinta 99' });
    assert.equal(r.s, 201, r.texto);
    assert.match(r.j.direccion_envio, /Calle 1 # 2-3/);
    assert.doesNotMatch(r.j.direccion_envio, /Otra calle/);
  });

  test('no se compra con la dirección de otra persona, ni con una que no existe ni con un identificador raro', async () => {
    const a = await nuevaClienta();
    const b = await nuevaClienta();
    const ajena = await guardar(a);
    const [{ total: antes }] = await filas('SELECT COUNT(*) AS total FROM Ordenes');
    for (const id of [ajena.direccion_id, 99999999]) {
      const r = await comprar(b.sesion, { direccion_id: id });
      assert.equal(r.s, 404, `${id}: ${r.texto}`);
    }
    // El personal registra la venta de un cliente: la dirección tiene que ser de ese cliente.
    const r = await comprar(vendedor, { cliente_id: b.clienteId, direccion_id: ajena.direccion_id });
    assert.equal(r.s, 404, r.texto);
    for (const raro of ['abc', 0, -3, {}, [1]]) {
      const x = await comprar(a.sesion, { direccion_id: raro });
      assert.equal(x.s, 400, `${JSON.stringify(raro)}: ${x.texto}`);
    }
    const [{ total: despues }] = await filas('SELECT COUNT(*) AS total FROM Ordenes');
    assert.equal(despues, antes, 'ninguno de esos intentos creó un pedido');
  });

  test('el personal puede registrar una venta con la dirección guardada del cliente', async () => {
    const c = await nuevaClienta();
    const d = await guardar(c);
    const r = await comprar(vendedor, { cliente_id: c.clienteId, direccion_id: d.direccion_id });
    assert.equal(r.s, 201, r.texto);
    assert.match(r.j.direccion_envio, /Calle 1 # 2-3/);
  });

  test('al eliminar la cuenta se van también sus direcciones', async () => {
    const c = await nuevaClienta();
    await guardar(c, { etiqueta: 'Casa' });
    await guardar(c, { etiqueta: 'Trabajo' });
    assert.equal((await filas('SELECT * FROM Direcciones WHERE cliente_id = ?', [c.clienteId])).length, 2);
    const r = await admin.delete(`/api/user/${c.usuarioId}`);
    assert.equal(r.s, 200, r.texto);
    assert.equal((await filas('SELECT * FROM Direcciones WHERE cliente_id = ?', [c.clienteId])).length, 0);
  });

  test('si la ficha se queda por tener pedidos, las direcciones guardadas igual se van con la cuenta', async () => {
    const c = await nuevaClienta();
    const d = await guardar(c);
    assert.equal((await comprar(c.sesion, { direccion_id: d.direccion_id })).s, 201);
    const r = await admin.delete(`/api/user/${c.usuarioId}`);
    assert.equal(r.s, 200, r.texto);
    assert.equal((await filas('SELECT * FROM Clientes WHERE cliente_id = ?', [c.clienteId])).length, 1, 'la ficha se conserva para el historial');
    assert.equal((await filas('SELECT * FROM Direcciones WHERE cliente_id = ?', [c.clienteId])).length, 0);
  });

  test('al eliminar una ficha sin cuenta ni pedidos se van sus direcciones', async () => {
    const f = await admin.post('/api/client', { nombre: 'Mostrador', apellido: 'Sin cuenta', correo_electronico: 'mostrador-sin-cuenta@prueba.test', telefono: '3001112233', autoriza_datos: true });
    assert.equal(f.s, 201, f.texto);
    const db = abrir(srv.archivo);
    await db.correr("INSERT INTO Direcciones (cliente_id, etiqueta, destinatario, telefono, direccion, ciudad, es_principal, creado_en) VALUES (?, 'Casa', 'Alguien', '3001112233', 'Calle 1 # 2-3', 'Cali', 1, datetime('now'))", [f.j.cliente_id]);
    await db.cerrar();
    const r = await admin.delete(`/api/client/${f.j.cliente_id}`);
    assert.equal(r.s, 200, r.texto);
    assert.equal((await filas('SELECT * FROM Direcciones WHERE cliente_id = ?', [f.j.cliente_id])).length, 0);
  });

  test('guardar direcciones no deja datos personales en la bitácora', async () => {
    const c = await nuevaClienta();
    const d = await guardar(c, { direccion: 'Carrera 77 # 88-99 confidencial', destinatario: 'Persona Secreta' });
    await c.sesion.put(`/api/direccion/${d.direccion_id}`, { ciudad: 'Pereira' });
    await c.sesion.delete(`/api/direccion/${d.direccion_id}`);
    const r = await admin.get('/api/bitacora');
    assert.equal(r.s, 200, r.texto);
    assert.doesNotMatch(r.texto, /confidencial|Persona Secreta/);
  });
});

describe('la migración de direcciones', () => {
  test('crea la tabla en una base que ya existía y no se repite', async () => {
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    const models = initModels(sequelize);
    await models.Client.sync(); // lo que ya había antes de esta migración
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luminar-direcciones-'));
    try {
      fs.copyFileSync(path.join(__dirname, '..', 'migrations', '014-direcciones-guardadas.js'), path.join(dir, '014-direcciones-guardadas.js'));
      const tablas = async () => (await sequelize.getQueryInterface().showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName));
      assert.ok(!(await tablas()).includes('Direcciones'), 'antes de migrar no existe');
      assert.deepEqual(await ejecutar({ sequelize, models, dir, log: () => {} }), ['014-direcciones-guardadas']);
      assert.ok((await tablas()).includes('Direcciones'), 'después de migrar existe');
      assert.deepEqual(await ejecutar({ sequelize, models, dir, log: () => {} }), [], 'no se repite');
    } finally {
      await sequelize.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
