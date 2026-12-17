'use strict';
// Un "Google" de mentira para las pruebas: publica sus claves públicas (JWKS) en un puerto local y firma credenciales
// (ID tokens, RS256) como lo haría Google. Así se prueba todo el camino menos a Google de verdad.

const http = require('node:http');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const CLIENT_ID = 'tienda-de-prueba-123456.apps.googleusercontent.com';

function nuevaLlave() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { publicKey, privateKey };
}

async function crearGoogle() {
  const llaves = new Map([['llave-1', nuevaLlave()]]);
  const estado = { peticiones: 0, caido: false, cuerpo: null };

  const servidor = http.createServer((req, res) => {
    estado.peticiones += 1;
    if (estado.caido) { res.statusCode = 503; return res.end('no disponible'); }
    res.setHeader('Content-Type', 'application/json');
    if (estado.cuerpo !== null) return res.end(estado.cuerpo);
    res.end(JSON.stringify({ keys: [...llaves].map(([kid, l]) => ({ ...l.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' })) }));
  });
  await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));

  // Firma una credencial. Cada campo se puede cambiar o quitar (undefined) para probar lo que debe rechazarse.
  function credencial({ kid = 'llave-1', llave, algorithm = 'RS256', ...campos } = {}) {
    const ahora = Math.floor(Date.now() / 1000);
    const contenido = {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      sub: '110000000000000000001',
      email: 'ana@gmail.com',
      email_verified: true,
      name: 'Ana Pérez',
      given_name: 'Ana',
      family_name: 'Pérez',
      iat: ahora,
      exp: ahora + 3600,
      ...campos,
    };
    // Un campo en undefined significa "que falte": jsonwebtoken lo rechazaría en exp e iat, así que se quita antes de firmar.
    // (Sin noTimestamp: con él jsonwebtoken borraría el iat que se le pide poner.)
    for (const clave of Object.keys(contenido)) if (contenido[clave] === undefined) delete contenido[clave];
    const opciones = { algorithm };
    if (kid) opciones.keyid = kid; // kid: null deja la cabecera sin identificador de clave
    return jwt.sign(contenido, (llave || llaves.get('llave-1')).privateKey, opciones);
  }

  // Una credencial con la cabecera que se pida pero con una firma RS256 auténtica: sirve para probar que la tienda no se fía
  // de lo que diga la cabecera sobre el algoritmo.
  function credencialConCabecera(cabecera, campos = {}) {
    const cuerpo = `${Buffer.from(JSON.stringify(cabecera)).toString('base64url')}.${credencial(campos).split('.')[1]}`;
    const firma = crypto.sign('RSA-SHA256', Buffer.from(cuerpo), llaves.get('llave-1').privateKey).toString('base64url');
    return `${cuerpo}.${firma}`;
  }

  return {
    url: `http://127.0.0.1:${servidor.address().port}/certs`,
    estado,
    credencial,
    credencialConCabecera,
    llavePublicaPem: (kid = 'llave-1') => llaves.get(kid).publicKey.export({ type: 'spki', format: 'pem' }),
    // Una llave que Google no publica (para firmas falsas) o una que Google publica desde ahora (rotación de claves).
    llaveAjena: nuevaLlave,
    agregarLlave(kid) { const l = nuevaLlave(); llaves.set(kid, l); return l; },
    cerrar: () => new Promise((resolver) => { servidor.close(() => resolver()); servidor.closeAllConnections(); }),
  };
}

module.exports = { crearGoogle, CLIENT_ID };
