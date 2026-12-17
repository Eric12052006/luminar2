// Ingreso con Google: comprueba la "credencial" (un ID token RS256) que el botón de Google entrega a la página.
// Se verifica aquí, en el servidor, sin librerías: firma con las claves públicas que Google publica (JWKS) y los datos
// que importan (quién la emitió, para qué tienda es, que no venció y que el correo está confirmado).
// La persona se identifica por `sub` (el identificador fijo que le da Google), nunca por el correo solo.

const crypto = require('node:crypto');
const config = require('../config');
const { normalizarCorreo, correoValido } = require('./correo');

const EMISORES = ['https://accounts.google.com', 'accounts.google.com'];
const LARGO_MAXIMO = 8192; // una credencial de Google mide ~1 KB; lo demás es basura
const PARTE = /^[A-Za-z0-9_-]+$/; // base64url
const TOLERANCIA_RELOJ_S = 300; // relojes distintos: una credencial "de dentro de 5 minutos" todavía se acepta

// codigo 'credencial': no vale (falsa, vencida, de otra tienda…). codigo 'servicio': no se pudo consultar a Google.
class ErrorGoogle extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = 'ErrorGoogle';
    this.codigo = codigo;
  }
}
const invalida = (motivo) => new ErrorGoogle('credencial', motivo);

const decodificar = (parte) => JSON.parse(Buffer.from(parte, 'base64url').toString('utf8'));
const texto = (valor, maximo) => (typeof valor === 'string' ? valor.trim().slice(0, maximo) : '');

// Nombre y apellido para la ficha de cliente: lo que mande Google por separado o, si no, el nombre completo partido en dos.
function nombresDe(datos, correo) {
  let nombre = texto(datos.given_name, 100);
  let apellido = texto(datos.family_name, 100);
  if (!nombre) {
    const [primero, ...resto] = texto(datos.name, 200).split(/\s+/).filter(Boolean);
    nombre = (primero || '').slice(0, 100);
    if (!apellido) apellido = resto.join(' ').slice(0, 100);
  }
  if (!nombre) nombre = correo.split('@')[0].slice(0, 100);
  return { nombre, apellido };
}

function crearVerificador({
  clientId,
  jwksUrl,
  ahora = Date.now,
  buscar = (...args) => fetch(...args),
  vidaClavesMs = 60 * 60 * 1000, // cada cuánto se vuelven a leer las claves de Google
  esperaReintentoMs = 60 * 1000, // mínimo entre una lectura y la siguiente, salga bien o mal
  tiempoMaximoMs = 5000,
}) {
  const guardado = { llaves: new Map(), cargadoEn: 0, ultimoIntento: -Infinity, ultimoError: null };
  let enCurso = null;

  async function leerClaves() {
    guardado.ultimoIntento = ahora();
    try {
      const respuesta = await buscar(jwksUrl, { signal: AbortSignal.timeout(tiempoMaximoMs), headers: { Accept: 'application/json' } });
      if (!respuesta.ok) throw new Error(`respondió ${respuesta.status}`);
      const cuerpo = await respuesta.json();
      if (!cuerpo || !Array.isArray(cuerpo.keys)) throw new Error('no es una lista de claves');
      const llaves = new Map();
      for (const jwk of cuerpo.keys) {
        if (!jwk || jwk.kty !== 'RSA' || typeof jwk.kid !== 'string') continue;
        if ((jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig')) continue;
        try { llaves.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })); } catch (_) { /* una clave rara no invalida las demás */ }
      }
      if (!llaves.size) throw new Error('la lista no trae ninguna clave utilizable');
      guardado.llaves = llaves;
      guardado.cargadoEn = ahora();
      guardado.ultimoError = null;
    } catch (error) {
      guardado.ultimoError = new ErrorGoogle('servicio', `No se pudieron leer las claves de Google: ${error.message}`);
      throw guardado.ultimoError;
    }
  }
  // Si varios ingresos llegan a la vez, una sola lectura sirve para todos.
  const leerUnaVez = () => {
    if (!enCurso) enCurso = leerClaves().finally(() => { enCurso = null; });
    return enCurso;
  };

  async function llaveDe(kid) {
    const sinClaves = guardado.llaves.size === 0;
    const puedeReintentar = () => ahora() - guardado.ultimoIntento >= esperaReintentoMs;
    if (sinClaves) {
      // Sin claves no se puede verificar nada. Si hace poco falló, se repite ese mismo error sin volver a llamar a Google.
      if (!puedeReintentar() && guardado.ultimoError) throw guardado.ultimoError;
      await leerUnaVez();
    } else if (ahora() - guardado.cargadoEn > vidaClavesMs && puedeReintentar()) {
      // Las guardadas ya son viejas: se renuevan, pero si Google no responde se siguen usando (rotan cada varios días).
      try { await leerUnaVez(); } catch (_) { /* seguimos con las que había */ }
    }
    let llave = guardado.llaves.get(kid);
    // Google rotó sus claves: una clave desconocida justifica releer la lista, pero no más de una vez por minuto.
    if (!llave && puedeReintentar()) {
      await leerUnaVez();
      llave = guardado.llaves.get(kid);
    }
    return llave || null;
  }

  async function verificar(token) {
    if (typeof token !== 'string' || token.length > LARGO_MAXIMO) throw invalida('no tiene forma de credencial');
    const partes = token.split('.');
    if (partes.length !== 3 || !partes.every((p) => PARTE.test(p))) throw invalida('no tiene forma de credencial');
    let cabecera; let datos;
    try { cabecera = decodificar(partes[0]); datos = decodificar(partes[1]); } catch (_) { throw invalida('no se puede leer'); }
    if (!cabecera || typeof cabecera !== 'object' || !datos || typeof datos !== 'object' || Array.isArray(datos)) throw invalida('no se puede leer');
    // Solo RS256, el que usa Google. Aceptar "lo que diga la cabecera" abre la puerta a "alg: none" y a firmar con la llave pública.
    if (cabecera.alg !== 'RS256' || typeof cabecera.kid !== 'string' || !cabecera.kid) throw invalida('algoritmo no permitido');

    const llave = await llaveDe(cabecera.kid);
    if (!llave) throw invalida('clave desconocida');
    const firmaValida = crypto.verify('RSA-SHA256', Buffer.from(`${partes[0]}.${partes[1]}`), llave, Buffer.from(partes[2], 'base64url'));
    if (!firmaValida) throw invalida('firma falsa');

    const ahoraS = Math.floor(ahora() / 1000);
    if (!EMISORES.includes(datos.iss)) throw invalida('no la emitió Google');
    if (datos.aud !== clientId) throw invalida('es para otra tienda');
    if (typeof datos.exp !== 'number' || datos.exp <= ahoraS) throw invalida('venció');
    if (typeof datos.iat === 'number' && datos.iat > ahoraS + TOLERANCIA_RELOJ_S) throw invalida('es de una fecha futura');
    if (typeof datos.nbf === 'number' && datos.nbf > ahoraS + TOLERANCIA_RELOJ_S) throw invalida('todavía no vale');
    if (typeof datos.sub !== 'string' || !datos.sub || datos.sub.length > 255) throw invalida('sin identificador de persona');
    const correo = normalizarCorreo(datos.email);
    if (!correoValido(correo)) throw invalida('sin correo');
    if (datos.email_verified !== true && datos.email_verified !== 'true') throw invalida('correo sin confirmar');

    return { sub: datos.sub, correo, ...nombresDe(datos, correo) };
  }

  return { verificar };
}

// El verificador de esta tienda: con el ID de cliente y las claves de Google que indica la configuración.
let predeterminado = null;
const activo = () => !!config.GOOGLE_CLIENT_ID;
function verificarCredencial(token) {
  if (!predeterminado) predeterminado = crearVerificador({ clientId: config.GOOGLE_CLIENT_ID, jwksUrl: config.GOOGLE_JWKS_URL });
  return predeterminado.verificar(token);
}

module.exports = { ErrorGoogle, crearVerificador, activo, verificarCredencial };
