'use strict';
// Ingreso con Google, solo para clientes. Aquí no se habla con Google de verdad: un "Google" de mentira (tests/ayuda/google.js)
// publica sus claves en un puerto local y firma las credenciales. Lo que sí se prueba es todo lo nuestro: que solo se acepte una
// credencial auténtica para ESTA tienda, que nunca se una sola una cuenta que ya existe con contraseña, que el personal no entre
// por aquí y que nadie quede registrado sin aceptar las políticas.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { crearServidor, CUENTAS } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const { crearGoogle, CLIENT_ID } = require('./ayuda/google');
const { crearVerificador } = require('../utils/google');
const config = require('../config');

const b64 = (objeto) => Buffer.from(JSON.stringify(objeto)).toString('base64url');
const rechaza = (promesa, codigo = 'credencial') => assert.rejects(promesa, (e) => {
  assert.equal(e.codigo, codigo, e.message);
  return true;
});
const MINUTO = 61 * 1000; // un poco más que la espera entre dos lecturas de las claves de Google

describe('la credencial de Google', () => {
  let google; let reloj = 0;
  const ahora = () => Date.now() + reloj;
  const verificador = (extra = {}) => crearVerificador({ clientId: CLIENT_ID, jwksUrl: google.url, ahora, ...extra });
  const contenidoDe = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

  before(async () => { google = await crearGoogle(); });
  after(() => google.cerrar());
  const reiniciar = () => { reloj = 0; google.estado.caido = false; google.estado.cuerpo = null; google.estado.peticiones = 0; };

  test('acepta una credencial bien firmada y devuelve quién es', async () => {
    reiniciar();
    const r = await verificador().verificar(google.credencial({ sub: '123', email: 'Ana@Gmail.com', given_name: 'Ana', family_name: 'Pérez' }));
    assert.deepEqual(r, { sub: '123', correo: 'ana@gmail.com', nombre: 'Ana', apellido: 'Pérez' });
  });

  test('si Google no manda nombre y apellido por separado, se arma con lo que haya', async () => {
    reiniciar();
    const v = verificador();
    const completo = await v.verificar(google.credencial({ given_name: undefined, family_name: undefined, name: 'María José Gómez' }));
    assert.equal(completo.nombre, 'María');
    assert.equal(completo.apellido, 'José Gómez');
    const sinNada = await v.verificar(google.credencial({ given_name: undefined, family_name: undefined, name: undefined, email: 'sin.nombre@gmail.com' }));
    assert.equal(sinNada.nombre, 'sin.nombre');
    assert.equal(sinNada.apellido, '');
  });

  test('acepta los dos nombres con los que Google se identifica', async () => {
    reiniciar();
    for (const iss of ['https://accounts.google.com', 'accounts.google.com']) {
      assert.equal((await verificador().verificar(google.credencial({ iss }))).sub, '110000000000000000001');
    }
  });

  test('rechaza lo que no es para esta tienda o no viene de Google', async () => {
    reiniciar();
    const v = verificador();
    await rechaza(v.verificar(google.credencial({ aud: 'otra-tienda.apps.googleusercontent.com' })));
    await rechaza(v.verificar(google.credencial({ aud: undefined })));
    await rechaza(v.verificar(google.credencial({ aud: [CLIENT_ID, 'otra'] })), 'credencial');
    await rechaza(v.verificar(google.credencial({ iss: 'https://accounts.google.com.falso.example' })));
    await rechaza(v.verificar(google.credencial({ iss: undefined })));
  });

  test('rechaza una credencial vencida o con fechas imposibles', async () => {
    reiniciar();
    const v = verificador();
    const ahoraS = Math.floor(Date.now() / 1000);
    await rechaza(v.verificar(google.credencial({ exp: ahoraS - 10 })));
    await rechaza(v.verificar(google.credencial({ exp: undefined })));
    await rechaza(v.verificar(google.credencial({ iat: ahoraS + 3600 })), 'credencial');
    // El reloj de la tienda corre: la que valía hace un momento ya no vale dentro de dos horas.
    const buena = google.credencial();
    assert.ok(await v.verificar(buena));
    reloj = 2 * 3600 * 1000;
    await rechaza(v.verificar(buena));
  });

  test('exige un correo confirmado por Google', async () => {
    reiniciar();
    const v = verificador();
    await rechaza(v.verificar(google.credencial({ email_verified: false })));
    await rechaza(v.verificar(google.credencial({ email_verified: 'false' })));
    await rechaza(v.verificar(google.credencial({ email_verified: undefined })));
    await rechaza(v.verificar(google.credencial({ email: undefined })));
    await rechaza(v.verificar(google.credencial({ email: 'esto-no-es-un-correo' })));
    // Algunas credenciales viejas de Google traen la confirmación como texto.
    assert.ok(await v.verificar(google.credencial({ email_verified: 'true' })));
  });

  test('sin identificador de persona (sub) no entra', async () => {
    reiniciar();
    await rechaza(verificador().verificar(google.credencial({ sub: undefined })));
    await rechaza(verificador().verificar(google.credencial({ sub: '' })));
    await rechaza(verificador().verificar(google.credencial({ sub: 12345 })));
    await rechaza(verificador().verificar(google.credencial({ sub: 'x'.repeat(256) })));
  });

  test('rechaza las firmas falsas, incluidos los trucos conocidos', async () => {
    reiniciar();
    const v = verificador();
    const valido = google.credencial();
    // Firmada con una llave que Google no publica, aunque diga ser la llave-1.
    await rechaza(v.verificar(google.credencial({ llave: google.llaveAjena() })));
    // Contenido cambiado después de firmar.
    const [cabecera, , firma] = valido.split('.');
    await rechaza(v.verificar(`${cabecera}.${b64({ ...contenidoDe(valido), email: 'otra@gmail.com' })}.${firma}`));
    // Sin firma ("alg: none").
    await rechaza(v.verificar(`${b64({ alg: 'none', typ: 'JWT', kid: 'llave-1' })}.${b64(contenidoDe(valido))}.`));
    await rechaza(v.verificar(`${b64({ alg: 'none', typ: 'JWT', kid: 'llave-1' })}.${b64(contenidoDe(valido))}.${firma}`));
    // Firmada con HMAC usando como secreto la llave PÚBLICA (que es de todos).
    const cuerpo = `${b64({ alg: 'HS256', typ: 'JWT', kid: 'llave-1' })}.${b64(contenidoDe(valido))}`;
    await rechaza(v.verificar(`${cuerpo}.${crypto.createHmac('sha256', google.llavePublicaPem()).update(cuerpo).digest('base64url')}`));
    // Otro algoritmo, aunque la firma sea auténtica.
    await rechaza(v.verificar(google.credencial({ algorithm: 'RS384' })));
    // Firma RS256 auténtica, pero la cabecera dice otro algoritmo: no se confía en lo que la cabecera diga.
    for (const alg of ['RS384', 'RS512', 'HS256', 'ES256', 'none', undefined]) {
      await rechaza(v.verificar(google.credencialConCabecera({ alg, typ: 'JWT', kid: 'llave-1' })), 'credencial');
    }
    assert.ok(await v.verificar(google.credencialConCabecera({ alg: 'RS256', typ: 'JWT', kid: 'llave-1' })), 'y con la cabecera correcta, esa misma firma sí vale');
    // Sin identificador de llave, o con uno que Google no tiene.
    await rechaza(v.verificar(google.credencial({ kid: null })));
    await rechaza(v.verificar(google.credencial({ kid: 'inventada' })));
  });

  test('rechaza lo que ni siquiera tiene forma de credencial', async () => {
    reiniciar();
    const v = verificador();
    for (const raro of ['', 'abc', 'a.b', 'a.b.c', 'a.b.c.d', '..', 'ñ.ñ.ñ', `${b64({ alg: 'RS256', kid: 'llave-1' })}.no-es-json.firma`, 123, null, undefined, {}, ['a.b.c'], 'x'.repeat(9000)]) {
      await rechaza(v.verificar(raro));
    }
    assert.equal(google.estado.peticiones, 0, 'ni siquiera se molesta a Google con basura');
  });

  test('guarda las claves de Google y no las pide en cada ingreso', async () => {
    reiniciar();
    const v = verificador();
    for (let i = 0; i < 4; i += 1) await v.verificar(google.credencial({ sub: `persona-${i}` }));
    assert.equal(google.estado.peticiones, 1);
  });

  test('aprende una clave nueva cuando Google rota las suyas', async () => {
    reiniciar();
    const v = verificador();
    await v.verificar(google.credencial());
    const nueva = google.agregarLlave('llave-2');
    reloj += MINUTO;
    assert.equal((await v.verificar(google.credencial({ kid: 'llave-2', llave: nueva, sub: 'con-la-clave-nueva' }))).sub, 'con-la-clave-nueva');
    assert.equal(google.estado.peticiones, 2);
  });

  test('un identificador de clave inventado no hace que se pida la lista una y otra vez', async () => {
    reiniciar();
    const v = verificador();
    await v.verificar(google.credencial());
    reloj += MINUTO;
    for (let i = 0; i < 6; i += 1) await rechaza(v.verificar(google.credencial({ kid: `inventada-${i}` })));
    assert.equal(google.estado.peticiones, 2, 'solo una lectura extra, no una por intento');
  });

  test('si Google no responde y no hay claves guardadas, es un problema del servicio y no de la persona', async () => {
    reiniciar();
    const v = verificador();
    google.estado.caido = true;
    await rechaza(v.verificar(google.credencial()), 'servicio');
    // Sin insistir: durante un minuto responde lo mismo sin volver a llamar a Google.
    await rechaza(v.verificar(google.credencial()), 'servicio');
    assert.equal(google.estado.peticiones, 1);
    google.estado.caido = false;
    reloj += MINUTO;
    assert.ok(await v.verificar(google.credencial()));
  });

  test('si Google deja de responder pero ya había claves, se siguen usando las que había', async () => {
    reiniciar();
    const v = verificador();
    await v.verificar(google.credencial());
    google.estado.caido = true;
    reloj = 2 * 3600 * 1000; // las claves guardadas ya son "viejas"
    const larga = google.credencial({ exp: Math.floor(Date.now() / 1000) + 4 * 3600 });
    assert.ok(await v.verificar(larga));
  });

  test('una respuesta que no es una lista de claves cuenta como servicio caído', async () => {
    reiniciar();
    google.estado.cuerpo = '<html>mantenimiento</html>';
    await rechaza(verificador().verificar(google.credencial()), 'servicio');
    google.estado.cuerpo = JSON.stringify({ keys: [] });
    await rechaza(verificador().verificar(google.credencial()), 'servicio');
    reiniciar();
  });
});

describe('ingreso con Google en el servidor', () => {
  let google; let srv; let bd; let vendedor; let admin;
  const VEND = CUENTAS.vendedor;
  const ANA = { sub: '110000000000000000001', email: 'ana@gmail.com' };

  const entrar = (credencial, extra = {}) => srv.nueva().post('/api/user/google', { credential: credencial, ...extra });
  const cuenta = async (where) => (await bd.todas(`SELECT * FROM Usuarios WHERE ${where}`))[0];

  before(async () => {
    google = await crearGoogle();
    srv = await crearServidor({ env: { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_JWKS_URL: google.url } });
    ({ admin, vendedor } = await srv.cuentas());
    bd = abrir(srv.archivo);
  });
  after(async () => { if (bd) await bd.cerrar(); if (srv) await srv.detener(); if (google) await google.cerrar(); });

  test('la pantalla de ingreso sabe que Google está activado, y la política de contenido deja cargar su botón', async () => {
    const r = await srv.nueva().get('/api/user/google/config');
    assert.equal(r.s, 200, r.texto);
    assert.deepEqual(r.j, { client_id: CLIENT_ID });
    const csp = (await srv.nueva().get('/login')).cab.get('content-security-policy');
    assert.match(csp, /script-src[^;]*https:\/\/accounts\.google\.com\/gsi\/client/);
    assert.match(csp, /frame-src[^;]*https:\/\/accounts\.google\.com\/gsi\//);
    assert.match(csp, /connect-src[^;]*https:\/\/accounts\.google\.com\/gsi\//);
    assert.match(csp, /style-src[^;]*https:\/\/accounts\.google\.com\/gsi\/style/);
    assert.match(csp, /frame-src 'self'/, 'seguimos sin dejar incrustar más sitios que Google');
  });

  test('sin configurar no hay botón, ni ruta, ni nada de Google en la política de contenido', async () => {
    const otro = await crearServidor({ admin: false });
    try {
      const s = otro.nueva();
      assert.deepEqual((await s.get('/api/user/google/config')).j, { client_id: null });
      assert.equal((await s.post('/api/user/google', { credential: google.credencial() })).s, 404);
      assert.ok(!/accounts\.google\.com/.test((await s.get('/login')).cab.get('content-security-policy')), 'el botón de Google no se permite si no está activado');
    } finally { await otro.detener(); }
  });

  test('una persona nueva: primero se le pide aceptar las políticas y mientras tanto no se crea nada', async () => {
    const r = await entrar(google.credencial());
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.requiere_aceptacion, true);
    assert.equal(r.j.correo_electronico, ANA.email);
    assert.equal(r.j.nombre, 'Ana');
    assert.equal(r.j.token, undefined);
    assert.equal(r.cab.getSetCookie().length, 0, 'sin sesión');
    for (const noValido of [false, 'true', 1, undefined, null]) {
      assert.equal((await entrar(google.credencial(), { acepta_politicas: noValido })).j.requiere_aceptacion, true, `no cuenta ${JSON.stringify(noValido)}`);
    }
    assert.equal(await cuenta(`correo_electronico = '${ANA.email}'`), undefined);
    assert.equal((await bd.todas(`SELECT * FROM Clientes WHERE correo_electronico = '${ANA.email}'`)).length, 0);
  });

  test('al aceptar se crea una cuenta de cliente ya confirmada, con su ficha y la constancia de haber aceptado', async () => {
    const s = srv.nueva();
    const r = await s.post('/api/user/google', { credential: google.credencial(), acepta_politicas: true });
    assert.equal(r.s, 201, r.texto);
    assert.equal(r.j.rol_id, 1);
    assert.equal(r.j.nuevo, true);
    assert.equal(r.j.nombre, 'Ana');
    assert.equal(r.j.correo_electronico, ANA.email);
    assert.ok(r.j.token && r.j.cliente_id && r.j.usuario_id);
    assert.ok(r.cab.getSetCookie().some((c) => c.startsWith('luminar_sesion=')), 'abre la sesión');
    assert.equal((await s.get('/api/user/yo/permisos')).j.rol_id, 1, 'la sesión sirve');

    const u = await cuenta(`correo_electronico = '${ANA.email}'`);
    assert.equal(u.google_sub, ANA.sub);
    assert.equal(u.rol_id, 1);
    assert.equal(u.estado, 'activo');
    assert.equal(u.correo_verificado, 1, 'Google ya confirmó el correo');
    assert.equal(u.totp_activo, 0);
    assert.equal(u.nombre, 'Ana');
    assert.equal(u.apellido, 'Pérez');
    const fichas = await bd.todas(`SELECT * FROM Clientes WHERE correo_electronico = '${ANA.email}'`);
    assert.equal(fichas.length, 1);
    assert.equal(fichas[0].cliente_id, r.j.cliente_id);
    const aceptaciones = await bd.todas(`SELECT * FROM Consentimientos WHERE usuario_id = ${u.usuario_id}`);
    assert.equal(aceptaciones.length, 1);
    assert.equal(aceptaciones[0].origen, 'google');
    assert.equal(aceptaciones[0].version, config.VERSION_POLITICAS);
    assert.equal(aceptaciones[0].cliente_id, r.j.cliente_id);
  });

  test('esa cuenta no tiene una contraseña que se pueda adivinar y Google no se ve en ninguna respuesta', async () => {
    for (const clave of ['', 'Clave-12345', 'Google-12345', ANA.sub, ANA.email]) {
      const r = await srv.nueva().post('/api/user/login', { correo_electronico: ANA.email, contrasena: clave });
      assert.ok([400, 401].includes(r.s), `con "${clave}" no debe entrar (${r.s})`);
    }
    const u = await cuenta(`correo_electronico = '${ANA.email}'`);
    const lista = await admin.get('/api/user');
    const ficha = await admin.get(`/api/user/${u.usuario_id}`);
    for (const r of [lista, ficha]) {
      assert.equal(r.s, 200);
      assert.ok(!r.texto.includes(ANA.sub), 'el identificador de Google no sale por la API');
      assert.ok(!/google_sub/.test(r.texto));
    }
  });

  test('la segunda vez entra directo, sin pedir aceptar otra vez, aunque el correo en Google haya cambiado', async () => {
    const antes = await cuenta(`google_sub = '${ANA.sub}'`);
    const r = await entrar(google.credencial({ email: 'ana.nueva@gmail.com' }));
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.nuevo, undefined);
    assert.equal(r.j.requiere_aceptacion, undefined);
    assert.equal(r.j.usuario_id, antes.usuario_id);
    assert.equal(r.j.correo_electronico, ANA.email, 'el correo guardado no cambia solo');
    assert.ok(r.j.token && r.j.cliente_id);
    const despues = await cuenta(`google_sub = '${ANA.sub}'`);
    assert.ok(despues.ultimo_acceso, 'queda anotado cuándo entró');
    assert.equal((await bd.todas(`SELECT * FROM Usuarios WHERE google_sub = '${ANA.sub}'`)).length, 1);
  });

  test('si ya existe una cuenta con ese correo y contraseña, Google no se une sola a ella', async () => {
    const antes = (await bd.todas('SELECT COUNT(*) AS n FROM Usuarios'))[0].n;
    const r = await entrar(google.credencial({ sub: 'otra-persona-1', email: CUENTAS.cliente.correo }), { acepta_politicas: true });
    assert.equal(r.s, 409, r.texto);
    assert.match(r.j.message, /Ya existe una cuenta con ese correo/);
    assert.equal(r.j.token, undefined);
    assert.equal(r.cab.getSetCookie().length, 0);
    // Sin aceptar nada también: no se le ofrece "crear la cuenta" si el correo ya está tomado.
    const sinAceptar = await entrar(google.credencial({ sub: 'otra-persona-1', email: CUENTAS.cliente.correo }));
    assert.equal(sinAceptar.s, 409, sinAceptar.texto);
    assert.equal(sinAceptar.j.requiere_aceptacion, undefined);
    assert.equal((await cuenta(`correo_electronico = '${CUENTAS.cliente.correo}'`)).google_sub, null, 'no quedó unida');
    assert.equal((await bd.todas('SELECT COUNT(*) AS n FROM Usuarios'))[0].n, antes, 'no se creó otra cuenta');
  });

  test('el personal del panel no entra por Google, ni con su correo ni con una cuenta unida a mano', async () => {
    assert.equal((await entrar(google.credencial({ sub: 'sub-nuevo-2', email: VEND.correo }), { acepta_politicas: true })).s, 409);
    await bd.correr(`UPDATE Usuarios SET google_sub = 'sub-del-personal' WHERE correo_electronico = '${VEND.correo}'`);
    const r = await entrar(google.credencial({ sub: 'sub-del-personal', email: 'vendedora@gmail.com' }));
    assert.equal(r.s, 403, r.texto);
    assert.match(r.j.message, /solo para clientes/i);
    assert.equal(r.j.token, undefined);
    assert.equal(r.cab.getSetCookie().length, 0);
    await bd.correr(`UPDATE Usuarios SET google_sub = NULL WHERE correo_electronico = '${VEND.correo}'`);
  });

  test('una cuenta inactiva no entra', async () => {
    await bd.correr(`UPDATE Usuarios SET estado = 'inactivo' WHERE google_sub = '${ANA.sub}'`);
    const r = await entrar(google.credencial());
    assert.equal(r.s, 403, r.texto);
    assert.match(r.j.message, /inactiva/i);
    assert.equal(r.cab.getSetCookie().length, 0);
    await bd.correr(`UPDATE Usuarios SET estado = 'activo' WHERE google_sub = '${ANA.sub}'`);
    assert.equal((await entrar(google.credencial())).s, 200);
  });

  test('una credencial falsa o ajena no entra y no explica por qué', async () => {
    const malas = [
      google.credencial({ aud: 'otra-tienda.apps.googleusercontent.com' }),
      google.credencial({ llave: google.llaveAjena() }),
      google.credencial({ exp: Math.floor(Date.now() / 1000) - 60 }),
      google.credencial({ email_verified: false }),
      'esto-no-es-una-credencial',
    ];
    for (const mala of malas) {
      const r = await entrar(mala, { acepta_politicas: true });
      assert.equal(r.s, 401, r.texto);
      assert.match(r.j.message, /No pudimos verificar tu cuenta de Google/);
      assert.ok(!/audience|firma|signature|expir|\biss\b|\bkid\b/i.test(r.j.message), 'sin pistas para quien prueba');
      assert.equal(r.cab.getSetCookie().length, 0);
    }
    assert.equal((await srv.nueva().post('/api/user/google', {})).s, 400);
    assert.equal((await srv.nueva().post('/api/user/google', { credential: 12345 })).s, 400);
  });

  test('si el correo ya tenía ficha de cliente (de una venta en mostrador), se usa esa y no se duplica', async () => {
    const c = await vendedor.post('/api/client', { nombre: 'Lola', apellido: 'Mora', correo_electronico: 'lola@gmail.com', telefono: '3151112233', autoriza_datos: true });
    assert.equal(c.s, 201, c.texto);
    const r = await entrar(google.credencial({ sub: 'sub-lola', email: 'lola@gmail.com', given_name: 'Lola', family_name: 'Mora' }), { acepta_politicas: true });
    assert.equal(r.s, 201, r.texto);
    assert.equal(r.j.cliente_id, c.j.cliente_id);
    assert.equal((await bd.todas("SELECT * FROM Clientes WHERE correo_electronico = 'lola@gmail.com'")).length, 1);
  });

  test('dos pulsaciones a la vez crean una sola cuenta y las dos terminan dentro', async () => {
    const credencial = () => google.credencial({ sub: 'sub-doble', email: 'doble@gmail.com', given_name: 'Doble', family_name: 'Clic' });
    const [a, b] = await Promise.all([entrar(credencial(), { acepta_politicas: true }), entrar(credencial(), { acepta_politicas: true })]);
    assert.deepEqual([a.s, b.s].sort(), [200, 201], `${a.texto} / ${b.texto}`);
    assert.equal(a.j.usuario_id, b.j.usuario_id);
    assert.equal((await bd.todas("SELECT * FROM Usuarios WHERE google_sub = 'sub-doble'")).length, 1);
    assert.equal((await bd.todas("SELECT * FROM Clientes WHERE correo_electronico = 'doble@gmail.com'")).length, 1);
    assert.equal((await bd.todas("SELECT * FROM Consentimientos WHERE correo = 'doble@gmail.com'")).length, 1, 'una sola constancia');
  });

  test('si Google no responde, la persona recibe un aviso de servicio y no un "credencial inválida"', async () => {
    google.estado.caido = true;
    await srv.reiniciar(); // proceso nuevo: sin claves guardadas
    const r = await entrar(google.credencial());
    assert.equal(r.s, 503, r.texto);
    assert.match(r.j.message, /No pudimos comunicarnos con Google/);
    google.estado.caido = false;
  });

  test('los intentos con Google tienen el mismo límite que el ingreso con contraseña', async () => {
    await srv.reiniciar({ LIMITE_INGRESOS: '3' });
    const estados = [];
    for (let i = 0; i < 5; i += 1) estados.push((await entrar('credencial-falsa')).s);
    assert.deepEqual(estados, [401, 401, 401, 429, 429]);
  });
});
