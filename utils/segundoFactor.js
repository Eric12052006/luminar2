// Verificación en dos pasos del personal (TOTP, RFC 6238): además de su contraseña, la persona escribe el código de 6 dígitos
// que muestra una app de autenticación (Google Authenticator, Microsoft Authenticator, Authy, 1Password…) y que cambia cada
// 30 segundos. No usa ningún servicio externo: todo se hace con el módulo crypto de Node.
//
//  - El secreto de cada cuenta se guarda cifrado (AES-256-GCM). La clave sale de CLAVE_2FA o, si no existe, de JWT_SECRET:
//    en producción conviene definir CLAVE_2FA aparte, porque cambiarla vuelve ilegibles los secretos guardados.
//  - Un código ya usado no vale otra vez: se recuerda el último "paso" de 30 segundos aceptado.
//  - Hay 10 códigos de respaldo de un solo uso por si se pierde el celular. Solo se guarda su huella (bcrypt).
//  - Tras 5 fallos seguidos se bloquea el segundo paso 15 minutos (lo aplican las rutas, usando las columnas de la cuenta).
//  - Entre la contraseña y el código, el servidor entrega un "ticket" de 5 minutos. No es una sesión: se firma con otra clave.

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { huellaDeClave } = require('./huella');

const PASO_SEGUNDOS = 30;
const DIGITOS = 6;
const VENTANA = 1; // se acepta el código del paso anterior y el siguiente, por si el reloj del celular se adelanta o se atrasa
const EMISOR = 'Luminar';
const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; // base32 (RFC 4648)
const ALFABETO_RESPALDO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0, O, 1 ni I: no se confunden al copiarlos a mano
const LARGO_RESPALDO = 10;
const CODIGOS_DE_RESPALDO = 10;
const COSTO_BCRYPT = 8; // los códigos tienen 50 bits al azar: no hace falta más

// ---------- base32 ----------
function aBase32(buffer) {
  let bits = 0; let valor = 0; let salida = '';
  for (const byte of buffer) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
    valor &= (1 << bits) - 1;
  }
  if (bits > 0) salida += ALFABETO[(valor << (5 - bits)) & 31];
  return salida;
}

function deBase32(texto) {
  const limpio = String(texto).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0; let valor = 0; const bytes = [];
  for (const letra of limpio) {
    const indice = ALFABETO.indexOf(letra);
    if (indice < 0) throw new Error('Secreto inválido');
    valor = (valor << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
      valor &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

// ---------- TOTP ----------
const nuevoSecreto = () => aBase32(crypto.randomBytes(20)); // 160 bits

const pasoDe = (ahoraMs = Date.now()) => Math.floor(ahoraMs / 1000 / PASO_SEGUNDOS);

function codigoDe(secretoBase32, paso) {
  const mensaje = Buffer.alloc(8);
  mensaje.writeBigUInt64BE(BigInt(paso));
  const huella = crypto.createHmac('sha1', deBase32(secretoBase32)).update(mensaje).digest();
  const desde = huella[huella.length - 1] & 0x0f;
  const numero = ((huella[desde] & 0x7f) << 24) | (huella[desde + 1] << 16) | (huella[desde + 2] << 8) | huella[desde + 3];
  return String(numero % 10 ** DIGITOS).padStart(DIGITOS, '0');
}

const iguales = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Devuelve el paso (de 30 segundos) al que corresponde el código, o null si no vale. Con ultimoPaso, un código que ya se usó
// (o uno más viejo) tampoco vale: así no se puede repetir un código visto por encima del hombro.
function verificar(secretoBase32, codigo, { ahora = Date.now(), ultimoPaso = null } = {}) {
  const texto = String(codigo || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(texto)) return null;
  const actual = pasoDe(ahora);
  let encontrado = null;
  for (let desvio = -VENTANA; desvio <= VENTANA; desvio++) {
    const paso = actual + desvio;
    // Se calculan siempre los tres, sin cortar en el primero que acierta.
    const coincide = iguales(codigoDe(secretoBase32, paso), texto);
    if (coincide && (ultimoPaso === null || ultimoPaso === undefined || paso > ultimoPaso)) encontrado = paso;
  }
  return encontrado;
}

// La dirección que lee la app de autenticación (se muestra como código QR y como texto).
function uriOtpauth({ secreto, cuenta, emisor = EMISOR }) {
  const etiqueta = `${encodeURIComponent(emisor)}:${encodeURIComponent(cuenta)}`;
  return `otpauth://totp/${etiqueta}?secret=${secreto}&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=${DIGITOS}&period=${PASO_SEGUNDOS}`;
}

// El código QR de esa dirección, como imagen SVG lista para <img src="…">.
function qrComoImagen(uri) {
  const qr = require('qrcode-generator')(0, 'M');
  qr.addData(uri);
  qr.make();
  return `data:image/svg+xml;base64,${Buffer.from(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })).toString('base64')}`;
}

// ---------- Secreto cifrado ----------
const claveDeCifrado = () => crypto.createHash('sha256').update(`luminar:segundo-factor:${process.env.CLAVE_2FA || config.JWT_SECRET}`).digest();

function cifrarSecreto(secreto) {
  const iv = crypto.randomBytes(12);
  const cifrador = crypto.createCipheriv('aes-256-gcm', claveDeCifrado(), iv);
  const datos = Buffer.concat([cifrador.update(String(secreto), 'utf8'), cifrador.final()]);
  return ['v1', iv.toString('base64url'), cifrador.getAuthTag().toString('base64url'), datos.toString('base64url')].join('.');
}

function descifrarSecreto(texto) {
  const [version, iv, etiqueta, datos] = String(texto || '').split('.');
  if (version !== 'v1' || !iv || !etiqueta || !datos) throw new Error('Formato del secreto desconocido');
  const descifrador = crypto.createDecipheriv('aes-256-gcm', claveDeCifrado(), Buffer.from(iv, 'base64url'));
  descifrador.setAuthTag(Buffer.from(etiqueta, 'base64url'));
  return Buffer.concat([descifrador.update(Buffer.from(datos, 'base64url')), descifrador.final()]).toString('utf8');
}

// ---------- Códigos de respaldo ----------
function nuevoCodigoDeRespaldo() {
  let texto = '';
  // 256 es múltiplo de 32: cada byte da una letra sin sesgo.
  for (const byte of crypto.randomBytes(LARGO_RESPALDO)) texto += ALFABETO_RESPALDO[byte % ALFABETO_RESPALDO.length];
  return `${texto.slice(0, 5)}-${texto.slice(5)}`;
}

function nuevosCodigosDeRespaldo(cantidad = CODIGOS_DE_RESPALDO) {
  const codigos = new Set();
  while (codigos.size < cantidad) codigos.add(nuevoCodigoDeRespaldo());
  return [...codigos];
}

const normalizarRespaldo = (texto) => String(texto || '').toUpperCase().replace(/[\s-]/g, '');
const esCodigoDeRespaldo = (texto) => new RegExp(`^[${ALFABETO_RESPALDO}]{${LARGO_RESPALDO}}$`).test(normalizarRespaldo(texto));

// Reemplaza todos los códigos de respaldo de la cuenta por unos nuevos. Devuelve los códigos en claro (se muestran una sola vez).
async function guardarCodigos(models, usuario_id, transaction) {
  const codigos = nuevosCodigosDeRespaldo();
  await models.CodigoRespaldo.destroy({ where: { usuario_id }, transaction });
  const filas = [];
  for (const codigo of codigos) filas.push({ usuario_id, codigo_hash: await bcrypt.hash(normalizarRespaldo(codigo), COSTO_BCRYPT), creado_en: new Date() });
  await models.CodigoRespaldo.bulkCreate(filas, { transaction });
  return codigos;
}

// Gasta un código de respaldo si es uno de los de la cuenta y no se había usado. Devuelve true o false.
async function usarCodigo(models, usuario_id, texto) {
  if (!esCodigoDeRespaldo(texto)) return false;
  const limpio = normalizarRespaldo(texto);
  const pendientes = await models.CodigoRespaldo.findAll({ where: { usuario_id, usado_en: null } });
  for (const fila of pendientes) {
    if (!(await bcrypt.compare(limpio, fila.codigo_hash))) continue;
    // Si dos peticiones llegan a la vez con el mismo código, solo una lo gasta.
    const [gastados] = await models.CodigoRespaldo.update({ usado_en: new Date() }, { where: { codigo_id: fila.codigo_id, usado_en: null } });
    return gastados === 1;
  }
  return false;
}

const restantes = (models, usuario_id) => models.CodigoRespaldo.count({ where: { usuario_id, usado_en: null } });

// ---------- Ticket entre la contraseña y el código ----------
// Se firma con una clave derivada de JWT_SECRET, distinta de la de las sesiones: un ticket nunca sirve como sesión ni al revés.
const claveDeTicket = () => crypto.createHmac('sha256', config.JWT_SECRET).update('luminar:ticket-2fa').digest('hex');
const AUDIENCIA = 'luminar-2fa';
function crearTicket(usuario, segundos = 5 * 60) {
  return jwt.sign({ usuario_id: usuario.usuario_id, pv: huellaDeClave(usuario.contrasena) }, claveDeTicket(), { expiresIn: segundos, audience: AUDIENCIA });
}

function leerTicket(token) {
  try { return jwt.verify(String(token), claveDeTicket(), { audience: AUDIENCIA }); } catch (_) { return null; }
}

module.exports = {
  PASO_SEGUNDOS, CODIGOS_DE_RESPALDO,
  aBase32, deBase32, nuevoSecreto, pasoDe, codigoDe, verificar, uriOtpauth, qrComoImagen,
  cifrarSecreto, descifrarSecreto,
  nuevoCodigoDeRespaldo, nuevosCodigosDeRespaldo, normalizarRespaldo, esCodigoDeRespaldo, guardarCodigos, usarCodigo, restantes,
  crearTicket, leerTicket,
};
