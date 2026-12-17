'use strict';
// Verificación en dos pasos del personal (TOTP, RFC 6238): además de la contraseña, un código de 6 dígitos que cambia cada
// 30 segundos y sale de una app de autenticación. Un código no sirve dos veces, 5 fallos bloquean 15 minutos y hay códigos de
// respaldo de un solo uso. Aquí la prueba hace de "app de autenticación": calcula el código con el secreto que recibe.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
// La clave con la que el servidor cifra los secretos: la prueba usa la misma para poder abrirlos y hacer de app de autenticación.
const CLAVE_2FA = 'clave-solo-para-pruebas-del-segundo-factor-0123456789';
process.env.CLAVE_2FA = CLAVE_2FA;

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { crearServidor, CUENTAS } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const config = require('../config');
const F = require('../utils/segundoFactor');

describe('algoritmo TOTP', () => {
  // Vectores de prueba del RFC 6238 (SHA-1, secreto "12345678901234567890"); el RFC los da con 8 dígitos y aquí se usan los 6 últimos.
  const SECRETO_RFC = F.aBase32(Buffer.from('12345678901234567890'));
  const VECTORES = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']];

  test('coincide con los vectores del RFC 6238', () => {
    assert.equal(SECRETO_RFC, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    for (const [segundos, esperado] of VECTORES) {
      assert.equal(F.codigoDe(SECRETO_RFC, F.pasoDe(segundos * 1000)), esperado, `a los ${segundos} s`);
    }
  });

  test('base32 va y vuelve, y rechaza letras que no existen', () => {
    for (const largo of [1, 5, 10, 20, 33]) {
      const bytes = require('node:crypto').randomBytes(largo);
      assert.deepEqual(F.deBase32(F.aBase32(bytes)), bytes);
    }
    assert.deepEqual(F.deBase32('gezd gnbv-gy3t'), F.deBase32('GEZDGNBVGY3T'), 'ignora minúsculas, espacios y guiones');
    assert.throws(() => F.deBase32('ABC1'), /inválido/i);
  });

  test('el secreto nuevo tiene 160 bits y nunca se repite', () => {
    const a = F.nuevoSecreto(); const b = F.nuevoSecreto();
    assert.match(a, /^[A-Z2-7]{32}$/);
    assert.notEqual(a, b);
  });

  test('acepta el código del paso anterior, el actual y el siguiente, y nada más', () => {
    const ahora = 1700000000000; const paso = F.pasoDe(ahora);
    for (const d of [-1, 0, 1]) assert.equal(F.verificar(SECRETO_RFC, F.codigoDe(SECRETO_RFC, paso + d), { ahora }), paso + d, `paso ${d}`);
    for (const d of [-2, 2, 10]) assert.equal(F.verificar(SECRETO_RFC, F.codigoDe(SECRETO_RFC, paso + d), { ahora }), null, `paso ${d}`);
  });

  test('un código que ya se usó (o uno más viejo) no vale otra vez', () => {
    const ahora = 1700000000000; const paso = F.pasoDe(ahora);
    const codigo = F.codigoDe(SECRETO_RFC, paso);
    assert.equal(F.verificar(SECRETO_RFC, codigo, { ahora, ultimoPaso: paso - 1 }), paso);
    assert.equal(F.verificar(SECRETO_RFC, codigo, { ahora, ultimoPaso: paso }), null);
    assert.equal(F.verificar(SECRETO_RFC, F.codigoDe(SECRETO_RFC, paso - 1), { ahora, ultimoPaso: paso }), null, 'uno más viejo que el último usado');
    assert.equal(F.verificar(SECRETO_RFC, F.codigoDe(SECRETO_RFC, paso + 1), { ahora, ultimoPaso: paso }), paso + 1);
  });

  test('solo acepta seis dígitos (con o sin espacios)', () => {
    const ahora = 1700000000000; const codigo = F.codigoDe(SECRETO_RFC, F.pasoDe(ahora));
    assert.ok(F.verificar(SECRETO_RFC, `${codigo.slice(0, 3)} ${codigo.slice(3)}`, { ahora }) !== null);
    for (const mal of ['', '12345', '1234567', 'abcdef', null, undefined, 123456.5]) assert.equal(F.verificar(SECRETO_RFC, mal, { ahora }), null, String(mal));
  });

  test('la dirección para la app lleva el correo codificado y el secreto', () => {
    const uri = F.uriOtpauth({ secreto: SECRETO_RFC, cuenta: 'ana+tienda@correo.com' });
    assert.ok(uri.startsWith('otpauth://totp/Luminar:ana%2Btienda%40correo.com?'), uri);
    assert.match(uri, /secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ/);
    assert.match(uri, /issuer=Luminar/);
    assert.match(uri, /digits=6/);
    assert.match(uri, /period=30/);
  });
});

describe('secreto cifrado, códigos de respaldo y ticket', () => {
  test('el secreto cifrado no se parece al original y solo se abre con la clave correcta', () => {
    const secreto = F.nuevoSecreto();
    const cifrado = F.cifrarSecreto(secreto);
    assert.ok(cifrado.startsWith('v1.'));
    assert.ok(!cifrado.includes(secreto));
    assert.equal(F.descifrarSecreto(cifrado), secreto);
    assert.notEqual(F.cifrarSecreto(secreto), cifrado, 'cada cifrado usa un valor al azar distinto');
    const partes = cifrado.split('.');
    partes[3] = Buffer.from('alterado').toString('base64url');
    assert.throws(() => F.descifrarSecreto(partes.join('.')), 'un secreto alterado no se abre');
    assert.throws(() => F.descifrarSecreto('basura'), /formato/i);
    assert.throws(() => F.descifrarSecreto(null));
  });

  test('los códigos de respaldo tienen formato fijo, no se repiten y se escriben como la gente quiera', () => {
    const codigos = F.nuevosCodigosDeRespaldo(10);
    assert.equal(codigos.length, 10);
    assert.equal(new Set(codigos).size, 10);
    for (const c of codigos) assert.match(c, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    assert.equal(F.normalizarRespaldo(' abcde-fghjk '), 'ABCDEFGHJK');
    assert.equal(F.normalizarRespaldo('abcde fghjk'), 'ABCDEFGHJK');
    assert.equal(F.esCodigoDeRespaldo('ABCDE-FGHJK'), true);
    assert.equal(F.esCodigoDeRespaldo('abcde fghjk'), true);
    assert.equal(F.esCodigoDeRespaldo('123456'), false);
    assert.equal(F.esCodigoDeRespaldo('ABCDE-FGHJ'), false);
  });

  test('el ticket del segundo paso vale cinco minutos y solo sirve para eso', () => {
    const usuario = { usuario_id: 7, contrasena: '$2a$10$hashdeejemplo' };
    const ticket = F.crearTicket(usuario);
    assert.equal(F.leerTicket(ticket).usuario_id, 7);
    assert.equal(F.leerTicket(F.crearTicket(usuario, -5)), null, 'vencido');
    assert.equal(F.leerTicket(ticket + 'x'), null, 'alterado');
    assert.equal(F.leerTicket('nada'), null);
    assert.equal(F.leerTicket(undefined), null);
    // Una sesión normal (firmada con JWT_SECRET) no se puede pasar por ticket, ni al revés.
    const sesion = jwt.sign({ usuario_id: 7, rol_id: 3 }, config.JWT_SECRET, { expiresIn: '1h' });
    assert.equal(F.leerTicket(sesion), null);
    assert.throws(() => jwt.verify(ticket, config.JWT_SECRET), 'el ticket no es una sesión');
  });
});

describe('verificación en dos pasos en el servidor', () => {
  let srv; let admin; let vendedor; let cliente; let bd;
  const VEND = CUENTAS.vendedor; const ADM = CUENTAS.admin;

  const usuarioDe = async (correo) => (await bd.todas(`SELECT * FROM Usuarios WHERE correo_electronico = '${correo}'`))[0];
  // La app de autenticación de la prueba: el código de este momento, o de unos pasos antes o después.
  const codigoAhora = (secreto, desvio = 0) => F.codigoDe(secreto, F.pasoDe(Date.now()) + desvio);
  const olvidarUso = (correo) => bd.correr(`UPDATE Usuarios SET totp_ultimo_paso = NULL, totp_fallos = 0, totp_bloqueo = NULL WHERE correo_electronico = '${correo}'`);

  const activar = async (sesion, cuenta) => {
    const p = await sesion.post('/api/user/2fa/preparar', { contrasena: cuenta.clave });
    assert.equal(p.s, 200, p.texto);
    const a = await sesion.post('/api/user/2fa/activar', { codigo: codigoAhora(p.j.secreto) });
    assert.equal(a.s, 200, a.texto);
    return { secreto: p.j.secreto, codigos: a.j.codigos };
  };
  // Primer paso del ingreso: contraseña. Devuelve la respuesta (con el ticket si pide el segundo paso).
  const ingresar = (cuenta) => srv.nueva().post('/api/user/login', { correo_electronico: cuenta.correo, contrasena: cuenta.clave });
  const segundoPaso = (sesion, ticket, codigo) => sesion.post('/api/user/login/2fa', { ticket, codigo });

  before(async () => {
    srv = await crearServidor({ env: { CLAVE_2FA } });
    ({ admin, vendedor, cliente } = await srv.cuentas());
    bd = abrir(srv.archivo);
  });
  after(async () => { if (bd) await bd.cerrar(); if (srv) await srv.detener(); });

  test('sin segundo factor activado, el ingreso del personal sigue igual', async () => {
    const r = await ingresar(VEND);
    assert.equal(r.s, 200, r.texto);
    assert.ok(r.j.token && r.j.usuario_id && !r.j.requiere_2fa);
    assert.deepEqual((await vendedor.get('/api/user/yo/2fa')).j, { personal: true, activo: false, codigos_restantes: 0 });
  });

  test('es solo para el personal: un cliente o un visitante no pueden prepararlo', async () => {
    assert.equal((await cliente.post('/api/user/2fa/preparar', { contrasena: CUENTAS.cliente.clave })).s, 403);
    assert.equal((await srv.nueva().post('/api/user/2fa/preparar', { contrasena: 'x' })).s, 401);
    assert.deepEqual((await cliente.get('/api/user/yo/2fa')).j, { personal: false, activo: false, codigos_restantes: 0 });
  });

  test('preparar pide la contraseña y entrega el secreto, la dirección y el código QR', async () => {
    assert.equal((await vendedor.post('/api/user/2fa/preparar', {})).s, 400);
    assert.equal((await vendedor.post('/api/user/2fa/preparar', { contrasena: 'otra-Clave-1' })).s, 400);
    const p = await vendedor.post('/api/user/2fa/preparar', { contrasena: VEND.clave });
    assert.equal(p.s, 200, p.texto);
    assert.match(p.j.secreto, /^[A-Z2-7]{32}$/);
    assert.ok(p.j.uri.startsWith('otpauth://totp/Luminar:vend%40prueba.test?'), p.j.uri);
    assert.ok(p.j.uri.includes(`secret=${p.j.secreto}`));
    assert.match(p.j.qr, /^data:image\/svg\+xml;base64,/);
    assert.match(Buffer.from(p.j.qr.split(',')[1], 'base64').toString(), /^<svg/);
  });

  test('el secreto se guarda cifrado y una cuenta solo preparada no cambia el ingreso', async () => {
    const p = await vendedor.post('/api/user/2fa/preparar', { contrasena: VEND.clave });
    const fila = await usuarioDe(VEND.correo);
    assert.ok(fila.totp_secreto.startsWith('v1.'));
    assert.ok(!fila.totp_secreto.includes(p.j.secreto));
    assert.equal(F.descifrarSecreto(fila.totp_secreto), p.j.secreto, 'lo guardado es el mismo secreto que se mostró');
    assert.equal(fila.totp_activo, 0);
    const r = await ingresar(VEND);
    assert.equal(r.s, 200);
    assert.ok(r.j.token && !r.j.requiere_2fa, 'mientras no se confirme con un código, no pide nada');
  });

  test('activar con un código equivocado no lo activa; con el correcto entrega 10 códigos de respaldo', async () => {
    const p = await vendedor.post('/api/user/2fa/preparar', { contrasena: VEND.clave });
    assert.equal((await vendedor.post('/api/user/2fa/activar', { codigo: '000000' })).s, 400);
    assert.equal((await vendedor.post('/api/user/2fa/activar', {})).s, 400);
    assert.equal((await usuarioDe(VEND.correo)).totp_activo, 0);
    const a = await vendedor.post('/api/user/2fa/activar', { codigo: codigoAhora(p.j.secreto) });
    assert.equal(a.s, 200, a.texto);
    assert.equal(a.j.codigos.length, 10);
    assert.equal(new Set(a.j.codigos).size, 10);
    assert.deepEqual((await vendedor.get('/api/user/yo/2fa')).j, { personal: true, activo: true, codigos_restantes: 10 });
    // Los códigos de respaldo solo se guardan como huella.
    const guardados = await bd.todas('SELECT codigo_hash, usado_en FROM CodigosRespaldo');
    assert.equal(guardados.length, 10);
    for (const g of guardados) { assert.match(g.codigo_hash, /^\$2[aby]\$/); assert.equal(g.usado_en, null); }
    for (const c of a.j.codigos) assert.ok(!JSON.stringify(guardados).includes(c.replace('-', '')));
    // Ya activada, preparar otra vez no la pisa.
    assert.equal((await vendedor.post('/api/user/2fa/preparar', { contrasena: VEND.clave })).s, 409);
  });

  test('ninguna consulta de cuentas muestra el secreto ni los contadores internos', async () => {
    const una = JSON.stringify((await vendedor.get(`/api/user/${vendedor.perfil.usuario_id}`)).j);
    const todas = JSON.stringify((await admin.get('/api/user')).j);
    const secreto = (await usuarioDe(VEND.correo)).totp_secreto;
    for (const texto of [una, todas]) {
      assert.ok(!texto.includes(secreto), 'el secreto cifrado tampoco');
      for (const campo of ['totp_secreto', 'totp_ultimo_paso', 'totp_fallos', 'totp_bloqueo']) assert.ok(!texto.includes(campo), campo);
    }
    const mia = (await vendedor.get(`/api/user/${vendedor.perfil.usuario_id}`)).j;
    assert.equal(mia.totp_activo, true);
    assert.equal((await admin.get('/api/user')).j.find((u) => u.correo_electronico === VEND.correo).totp_activo, true);
  });

  test('con el segundo factor activo, la contraseña sola no abre sesión: pide el código', async () => {
    const sesion = srv.nueva();
    const r = await sesion.post('/api/user/login', { correo_electronico: VEND.correo, contrasena: VEND.clave });
    assert.equal(r.s, 200, r.texto);
    assert.equal(r.j.requiere_2fa, true);
    assert.ok(r.j.ticket);
    assert.equal(r.j.token, undefined);
    assert.equal(r.j.usuario_id, undefined);
    assert.equal(r.cab.getSetCookie().length, 0, 'ninguna cookie de sesión todavía');
    assert.equal((await sesion.get('/api/user/yo/permisos')).s, 401);
    // El ticket no es una sesión: no se puede mandar como si lo fuera.
    assert.equal((await sesion.f('GET', '/api/user/yo/permisos', undefined, { Authorization: `Bearer ${r.j.ticket}` })).s, 401);
    assert.equal((await sesion.f('GET', '/api/user/yo/2fa', undefined, { Cookie: `luminar_sesion=${r.j.ticket}` })).s, 401);
    // Una contraseña equivocada sigue dando el mismo error de siempre, sin ticket.
    const mal = await srv.nueva().post('/api/user/login', { correo_electronico: VEND.correo, contrasena: 'Equivocada-1' });
    assert.equal(mal.s, 401);
    assert.equal(mal.j.ticket, undefined);
  });

  test('el código de la app completa el ingreso; el mismo código no sirve una segunda vez', async () => {
    await olvidarUso(VEND.correo);
    const secreto = await secretoDe(VEND.correo);
    const { j: { ticket } } = await ingresar(VEND);
    const codigo = codigoAhora(secreto);
    const sesion = srv.nueva();
    const ok = await segundoPaso(sesion, ticket, codigo);
    assert.equal(ok.s, 200, ok.texto);
    assert.equal(ok.j.rol_id, 2);
    assert.ok(ok.j.token && ok.j.permisos.length);
    assert.equal((await sesion.get('/api/user/yo/permisos')).s, 200, 'ya tiene sesión');
    // Alguien que vio el código por encima del hombro lo intenta justo después.
    const { j: { ticket: otro } } = await ingresar(VEND);
    const repetido = await segundoPaso(srv.nueva(), otro, codigo);
    assert.equal(repetido.s, 401);
    assert.match(repetido.j.message, /incorrecto|usado/i);
  });

  test('un código de otra hora no sirve, y 5 fallos seguidos bloquean 15 minutos aunque luego llegue el bueno', async () => {
    await olvidarUso(VEND.correo);
    const secreto = await secretoDe(VEND.correo);
    const { j: { ticket } } = await ingresar(VEND);
    const lejano = codigoAhora(secreto, 5);
    for (let i = 1; i <= 4; i++) assert.equal((await segundoPaso(srv.nueva(), ticket, lejano)).s, 401, `fallo ${i}`);
    assert.equal((await usuarioDe(VEND.correo)).totp_fallos, 4);
    const quinto = await segundoPaso(srv.nueva(), ticket, '000000');
    assert.equal(quinto.s, 429);
    assert.match(quinto.j.message, /intentos/i);
    const fila = await usuarioDe(VEND.correo);
    assert.ok(fila.totp_bloqueo, 'queda anotado hasta cuándo');
    // Bloqueado: ni el código correcto pasa.
    assert.equal((await segundoPaso(srv.nueva(), ticket, codigoAhora(secreto))).s, 429);
    // Pasados los 15 minutos, vuelve a funcionar.
    await bd.correr(`UPDATE Usuarios SET totp_bloqueo = '2020-01-01 00:00:00.000 +00:00' WHERE correo_electronico = '${VEND.correo}'`);
    assert.equal((await segundoPaso(srv.nueva(), ticket, codigoAhora(secreto))).s, 200);
    assert.equal((await usuarioDe(VEND.correo)).totp_fallos, 0, 'acertar borra los fallos');
  });

  test('un código de respaldo sirve una sola vez y se puede escribir en minúsculas o con espacio', async () => {
    await olvidarUso(VEND.correo);
    // Se generan códigos nuevos con la contraseña y un código de la app, y se usa uno.
    const secreto = await secretoDe(VEND.correo);
    const nuevos = await vendedor.post('/api/user/2fa/codigos', { contrasena: VEND.clave, codigo: codigoAhora(secreto, 1) });
    assert.equal(nuevos.s, 200, nuevos.texto);
    assert.equal(nuevos.j.codigos.length, 10);
    const [uno, dos] = nuevos.j.codigos;
    const { j: { ticket } } = await ingresar(VEND);
    const escrito = uno.toLowerCase().replace('-', ' ');
    const ok = await segundoPaso(srv.nueva(), ticket, escrito);
    assert.equal(ok.s, 200, ok.texto);
    assert.equal(ok.j.codigos_restantes, 9);
    assert.equal((await segundoPaso(srv.nueva(), ticket, uno)).s, 401, 'ya se usó');
    assert.equal((await usuarioDe(VEND.correo)).totp_fallos, 1, 'el código ya usado cuenta como un fallo');
    assert.equal((await segundoPaso(srv.nueva(), ticket, dos)).s, 200, 'otro código distinto sí sirve');
  });

  test('el ticket deja de valer si la contraseña cambia después de darlo', async () => {
    await olvidarUso(VEND.correo);
    const secreto = await secretoDe(VEND.correo);
    const { j: { ticket } } = await ingresar(VEND);
    // Se restaura el mismo texto de la contraseña (no uno nuevo): la sesión abierta de esta cuenta depende de él.
    const original = (await usuarioDe(VEND.correo)).contrasena;
    await bd.correr(`UPDATE Usuarios SET contrasena = '${bcrypt.hashSync('Otra-Clave-9876', 8)}' WHERE correo_electronico = '${VEND.correo}'`);
    const r = await segundoPaso(srv.nueva(), ticket, codigoAhora(secreto));
    assert.equal(r.s, 401);
    assert.match(r.j.message, /venci/i);
    await bd.correr(`UPDATE Usuarios SET contrasena = '${original}' WHERE correo_electronico = '${VEND.correo}'`);
  });

  test('segundo paso sin ticket, con ticket inventado o de una cuenta desactivada: no entra', async () => {
    const s = srv.nueva();
    assert.equal((await segundoPaso(s, undefined, '123456')).s, 401);
    assert.equal((await segundoPaso(s, 'inventado', '123456')).s, 401);
    assert.equal((await segundoPaso(s, jwt.sign({ usuario_id: 1 }, config.JWT_SECRET), '123456')).s, 401, 'una sesión no es un ticket');
    await olvidarUso(VEND.correo);
    const secreto = await secretoDe(VEND.correo);
    const { j: { ticket } } = await ingresar(VEND);
    await bd.correr(`UPDATE Usuarios SET estado = 'inactivo' WHERE correo_electronico = '${VEND.correo}'`);
    assert.equal((await segundoPaso(s, ticket, codigoAhora(secreto))).s, 403);
    await bd.correr(`UPDATE Usuarios SET estado = 'activo' WHERE correo_electronico = '${VEND.correo}'`);
  });

  test('desactivar pide la contraseña y un código, y deja la cuenta como antes', async () => {
    await olvidarUso(VEND.correo);
    const secreto = await secretoDe(VEND.correo);
    assert.equal((await vendedor.post('/api/user/2fa/desactivar', { contrasena: 'Equivocada-1', codigo: codigoAhora(secreto, 1) })).s, 400);
    assert.equal((await vendedor.post('/api/user/2fa/desactivar', { contrasena: VEND.clave, codigo: '000000' })).s, 401);
    assert.equal((await vendedor.post('/api/user/2fa/desactivar', { contrasena: VEND.clave })).s, 400);
    const ok = await vendedor.post('/api/user/2fa/desactivar', { contrasena: VEND.clave, codigo: codigoAhora(secreto, 1) });
    assert.equal(ok.s, 200, ok.texto);
    const fila = await usuarioDe(VEND.correo);
    assert.equal(fila.totp_activo, 0);
    assert.equal(fila.totp_secreto, null);
    assert.equal((await bd.todas('SELECT * FROM CodigosRespaldo')).length, 0);
    const r = await ingresar(VEND);
    assert.ok(r.j.token && !r.j.requiere_2fa, 'vuelve a entrar solo con la contraseña');
    assert.equal((await vendedor.post('/api/user/2fa/desactivar', { contrasena: VEND.clave, codigo: '123456' })).s, 400, 'ya no estaba activada');
  });

  test('el administrador puede quitar el segundo factor de otra cuenta; un vendedor no puede con la de nadie', async () => {
    const { secreto } = await activar(vendedor, VEND);
    const adm = await activar(admin, ADM);
    assert.equal(adm.codigos.length, 10);
    const idVend = vendedor.perfil.usuario_id;
    const idAdm = admin.perfil.usuario_id;
    // Un vendedor no toca la cuenta de otro, ni siquiera la suya por esta vía.
    assert.equal((await vendedor.post(`/api/user/${idAdm}/2fa/reiniciar`)).s, 403);
    assert.equal((await vendedor.post(`/api/user/${idVend}/2fa/reiniciar`)).s, 403);
    // El administrador no se lo quita a sí mismo sin código: tiene que desactivarlo.
    assert.equal((await admin.post(`/api/user/${idAdm}/2fa/reiniciar`)).s, 400);
    const ok = await admin.post(`/api/user/${idVend}/2fa/reiniciar`);
    assert.equal(ok.s, 200, ok.texto);
    const fila = await usuarioDe(VEND.correo);
    assert.equal(fila.totp_activo, 0);
    assert.equal(fila.totp_secreto, null);
    assert.equal((await ingresar(VEND)).j.requiere_2fa, undefined);
    assert.equal((await admin.post(`/api/user/${idVend}/2fa/reiniciar`)).s, 400, 'ya no tenía nada que quitar');
    assert.equal((await admin.post('/api/user/99999/2fa/reiniciar')).s, 404);
    assert.ok(secreto);
  });

  test('activar, desactivar y quitar quedan en la bitácora, sin ningún dato secreto', async () => {
    const adm = await secretoDe(ADM.correo);
    await olvidarUso(ADM.correo);
    assert.equal((await admin.post('/api/user/2fa/desactivar', { contrasena: ADM.clave, codigo: codigoAhora(adm, 1) })).s, 200);
    const r = await admin.get('/api/bitacora?entidad=usuario&limite=100');
    assert.equal(r.s, 200, r.texto);
    const acciones = r.j.registros.map((x) => x.accion);
    for (const esperada of ['usuario.2fa_activar', 'usuario.2fa_desactivar', 'usuario.2fa_reiniciar', 'usuario.2fa_codigos']) {
      assert.ok(acciones.includes(esperada), `falta ${esperada}`);
    }
    const quitar = r.j.registros.find((x) => x.accion === 'usuario.2fa_reiniciar');
    assert.match(quitar.resumen, /Vendedora Prueba/);
    assert.equal(quitar.quien, 'Administrador Luminar');
    const texto = JSON.stringify(r.j);
    assert.ok(!/otpauth|totp_secreto|v1\./.test(texto));
    assert.ok(!texto.includes(adm), 'el secreto de la app no aparece');
  });

  test('el script reiniciar-2fa.js quita la verificación desde el servidor y queda anotado como hecho por el sistema', async () => {
    await activar(vendedor, VEND);
    const idVend = (await usuarioDe(VEND.correo)).usuario_id;
    assert.equal((await bd.todas(`SELECT * FROM CodigosRespaldo WHERE usuario_id = ${idVend}`)).length, 10);
    // Sin correo o con uno que no existe, no hace nada y avisa.
    assert.notEqual(srv.ejecutar('scripts/reiniciar-2fa.js').status, 0);
    const desconocido = srv.ejecutar('scripts/reiniciar-2fa.js', ['nadie@prueba.test']);
    assert.notEqual(desconocido.status, 0);
    assert.match(desconocido.stderr, /No hay ninguna cuenta/);
    assert.equal((await usuarioDe(VEND.correo)).totp_activo, 1, 'sigue activa');
    // Con el correo (en mayúsculas también) la deja como antes de activarla.
    const r = srv.ejecutar('scripts/reiniciar-2fa.js', [VEND.correo.toUpperCase()]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Verificación en dos pasos quitada/);
    const fila = await usuarioDe(VEND.correo);
    assert.equal(fila.totp_activo, 0);
    assert.equal(fila.totp_secreto, null);
    assert.equal(fila.totp_fallos, 0);
    assert.equal((await bd.todas(`SELECT * FROM CodigosRespaldo WHERE usuario_id = ${idVend}`)).length, 0);
    assert.equal((await ingresar(VEND)).j.requiere_2fa, undefined, 'vuelve a entrar solo con la contraseña');
    const b = await admin.get('/api/bitacora?entidad=usuario&limite=100');
    const anotado = b.j.registros.find((x) => x.accion === 'usuario.2fa_reiniciar' && /desde el servidor/.test(x.resumen));
    assert.ok(anotado, 'queda en la bitácora');
    assert.equal(anotado.quien, 'Sistema');
    assert.match(anotado.resumen, /Vendedora Prueba/);
    // Si ya no tenía nada que quitar, lo dice y no cambia nada.
    const otra = srv.ejecutar('scripts/reiniciar-2fa.js', [VEND.correo]);
    assert.equal(otra.status, 0, otra.stderr);
    assert.match(otra.stdout, /no tiene verificación en dos pasos/);
  });

  // El secreto en claro lo tiene solo la app; la prueba lo abre con la misma clave que usa el servidor.
  async function secretoDe(correo) {
    return F.descifrarSecreto((await usuarioDe(correo)).totp_secreto);
  }
});
