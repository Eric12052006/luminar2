// Control de acceso: quién está conectado, qué rol tiene y qué registros le pertenecen.
// Roles: 1 Cliente, 2 Vendedor, 3 Administrador.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const config = require('../config');
const { porCorreo } = require('../utils/correo');
const { efectivos } = require('../utils/permisos');

const COOKIE = 'luminar_sesion';
const DURACION_MS = 24 * 60 * 60 * 1000;
const CLIENTE = 1;
const VENDEDOR = 2;
const ADMIN = 3;

// Huella corta de la contraseña guardada: si la contraseña cambia, las sesiones anteriores dejan de valer.
const huella = (contrasenaCifrada) => crypto.createHash('sha256').update(String(contrasenaCifrada || '')).digest('hex').slice(0, 16);
// Sesiones cerradas (jti -> vencimiento). Se limpian solas cuando el token ya habría vencido.
// Viven en memoria para consultarlas rápido y también en la tabla SesionesCerradas, que se vuelve a leer al arrancar.
const cerradas = new Map();
let tablaCerradas = null;
function limpiarCerradas() {
  const ahora = Date.now();
  for (const [jti, vence] of cerradas) if (vence < ahora) cerradas.delete(jti);
}
// Al arrancar: borra las sesiones cerradas que ya vencieron y recuerda las demás.
async function cargarCerradas(models) {
  tablaCerradas = models.SesionCerrada;
  await tablaCerradas.destroy({ where: { vence: { [Op.lt]: new Date() } } });
  for (const fila of await tablaCerradas.findAll()) cerradas.set(fila.jti, fila.vence.getTime());
  return cerradas.size;
}

function firmar(usuario) {
  return jwt.sign(
    { usuario_id: usuario.usuario_id, rol_id: usuario.rol_id, pv: huella(usuario.contrasena), jti: crypto.randomUUID() },
    config.JWT_SECRET,
    { expiresIn: '24h' },
  );
}

// Anula el token de una sesión que se cierra, aunque alguien conserve una copia de la cookie.
async function revocar(token) {
  if (!token) return;
  let datos;
  try { datos = jwt.verify(token, config.JWT_SECRET); } catch (_) { return; /* ya vencido o inválido: no hay nada que anular */ }
  if (!datos.jti) return;
  const vence = (datos.exp || 0) * 1000;
  cerradas.set(datos.jti, vence);
  limpiarCerradas();
  if (tablaCerradas) {
    try { await tablaCerradas.upsert({ jti: datos.jti, vence: new Date(vence) }); }
    catch (error) { console.error('No se pudo guardar la sesión cerrada:', error.message); }
  }
}

// Guarda la sesión en una cookie que el navegador envía solo y que el JavaScript de la página no puede leer.
function abrirSesion(res, usuario) {
  const token = firmar(usuario);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.NODE_ENV === 'production',
    maxAge: DURACION_MS,
  });
  return token;
}

function cerrarSesion(res) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: config.NODE_ENV === 'production' });
}

function leerToken(req) {
  const cabecera = req.headers.authorization || '';
  return (req.cookies && req.cookies[COOKIE]) || (cabecera.startsWith('Bearer ') ? cabecera.slice(7) : null);
}

module.exports = function crearAcceso(models) {
  const { User, Client } = models;

  // Identifica al usuario en cada petición y comprueba que su cuenta siga activa.
  async function identificar(req, res, next) {
    req.usuario = null;
    const token = leerToken(req);
    if (token) {
      try {
        const datos = jwt.verify(token, config.JWT_SECRET);
        const usuario = await User.findByPk(datos.usuario_id, { attributes: ['usuario_id', 'rol_id', 'nombre', 'apellido', 'correo_electronico', 'estado', 'contrasena', 'permisos'] });
        const vigente = !(datos.jti && cerradas.has(datos.jti)) && datos.pv === huella(usuario && usuario.contrasena);
        if (usuario && usuario.estado === 'activo' && vigente) {
          req.usuario = { usuario_id: usuario.usuario_id, rol_id: usuario.rol_id, nombre: [usuario.nombre, usuario.apellido].filter(Boolean).join(' '), correo: usuario.correo_electronico, permisos: efectivos(usuario.rol_id, usuario.permisos) };
        }
      } catch (_) { /* token vencido o alterado: se trata como visitante */ }
    }
    next();
  }

  const sesion = (req, res, next) =>
    req.usuario ? next() : res.status(401).json({ message: 'Inicia sesión para continuar' });

  const rol = (...permitidos) => (req, res, next) => {
    if (!req.usuario) return res.status(401).json({ message: 'Inicia sesión para continuar' });
    return permitidos.includes(req.usuario.rol_id) ? next() : res.status(403).json({ message: 'No tienes permiso para esta acción' });
  };

  const personal = rol(VENDEDOR, ADMIN);
  const administrador = rol(ADMIN);

  // Pasa quien tenga al menos uno de esos permisos (el administrador los tiene todos).
  const tiene = (req, claves) => !!req.usuario && claves.some((c) => req.usuario.permisos.includes(c));
  const permiso = (...claves) => (req, res, next) => {
    if (!req.usuario) return res.status(401).json({ message: 'Inicia sesión para continuar' });
    return tiene(req, claves) ? next() : res.status(403).json({ message: 'No tienes permiso para esta acción' });
  };
  // Igual que permiso(), pero un cliente sigue su camino: sus propias reglas lo limitan a lo suyo.
  const permisoOCliente = (...claves) => (req, res, next) => {
    if (!req.usuario) return res.status(401).json({ message: 'Inicia sesión para continuar' });
    return req.usuario.rol_id === CLIENTE || tiene(req, claves) ? next() : res.status(403).json({ message: 'No tienes permiso para esta acción' });
  };

  // El cliente (fila de Clientes) de la sesión se busca por correo.
  async function clienteDeSesion(req) {
    if (req._cliente === undefined) {
      req._cliente = await Client.findOne({ where: porCorreo(req.usuario.correo) });
    }
    return req._cliente;
  }

  const sinSesion = (res) => res.status(401).json({ message: 'Inicia sesión para continuar' });
  const prohibido = (res, texto) => res.status(403).json({ message: texto });
  const esCliente = (req) => req.usuario && req.usuario.rol_id === CLIENTE;

  // Nivel de la ruta completa: un cliente solo trabaja con lo suyo. Se obliga su identificador en la
  // consulta y en el cuerpo de la petición. El personal ve y edita todo.
  async function soloLoPropio(req, res, next) {
    if (!req.usuario) return sinSesion(res);
    if (!esCliente(req)) return next();
    try {
      const mio = await clienteDeSesion(req);
      if (!mio) return prohibido(res, 'Tu cuenta aún no tiene un perfil de cliente');
      for (const clave of ['clienteId', 'cliente_id']) {
        if (req.query[clave] !== undefined && String(req.query[clave]) !== String(mio.cliente_id)) {
          return prohibido(res, 'No tienes permiso para ver datos de otro cliente');
        }
      }
      if (req.method !== 'GET' && req.body && typeof req.body === 'object') req.body.cliente_id = mio.cliente_id;
      req.clienteId = mio.cliente_id;
      next();
    } catch (error) { next(error); }
  }

  // Nivel de parámetro de ruta (router.param): se ejecuta cuando la ruta trae :id, :clienteId u :ordenId.
  const paramClienteId = async (req, res, next, valor) => {
    if (!esCliente(req)) return next();
    const mio = await clienteDeSesion(req);
    return mio && String(mio.cliente_id) === String(valor) ? next() : prohibido(res, 'No tienes permiso para ver datos de otro cliente');
  };

  // El registro apuntado por :id (un carrito, un deseo, una orden) debe ser del cliente.
  const paramRegistro = (nombreModelo, campo = 'cliente_id') => async (req, res, next, valor) => {
    if (!esCliente(req)) return next();
    try {
      const mio = await clienteDeSesion(req);
      const registro = await models[nombreModelo].findByPk(valor);
      if (registro && (!mio || String(registro[campo]) !== String(mio.cliente_id))) {
        return prohibido(res, 'No tienes permiso para modificar este registro');
      }
      next();
    } catch (error) { next(error); }
  };

  const paramOrden = paramRegistro('Order');
  const paramMiOrdenPorId = async (req, res, next, valor) => paramOrden(req, res, next, valor);

  // Rutas /:id de Clientes: el cliente solo ve su propia ficha.
  const paramCliente = async (req, res, next, valor) => {
    if (!req.usuario) return sinSesion(res);
    return paramClienteId(req, res, next, valor);
  };

  // Rutas /:id de Usuarios: el administrador ve a todos; los demás, solo su cuenta.
  const paramUsuario = (req, res, next, valor) => {
    if (!req.usuario) return sinSesion(res);
    if (req.usuario.rol_id === ADMIN || String(req.usuario.usuario_id) === String(valor)) return next();
    return prohibido(res, 'No tienes permiso para esta cuenta');
  };

  // Para pantallas: sin sesión vuelve al inicio; con otro rol lo lleva a su propia página.
  const INICIO_POR_ROL = { [CLIENTE]: '/indexCliente', [VENDEDOR]: '/panel', [ADMIN]: '/panel' };
  const pantalla = (...permitidos) => (req, res, next) => {
    if (!req.usuario) return res.redirect('/');
    if (permitidos.includes(req.usuario.rol_id)) return next();
    return res.redirect(INICIO_POR_ROL[req.usuario.rol_id] || '/');
  };

  // Pantalla del panel que exige un permiso; sin él, la persona vuelve al inicio del panel.
  const pantallaCon = (...claves) => (req, res, next) => {
    if (!req.usuario) return res.redirect('/');
    if (req.usuario.rol_id === CLIENTE) return res.redirect('/indexCliente');
    return tiene(req, claves) ? next() : res.redirect('/panel');
  };

  return {
    identificar, sesion, rol, personal, administrador, soloLoPropio, pantalla, permiso, permisoOCliente, pantallaCon, tiene,
    parametros: {
      user: { id: paramUsuario },
      client: { id: paramCliente },
      cart: { id: paramRegistro('Cart'), clienteId: paramClienteId },
      wishlist: { id: paramRegistro('Wishlist'), clienteId: paramClienteId },
      order: { id: paramMiOrdenPorId },
      orderDetail: { ordenId: paramOrden },
    },
    CLIENTE, VENDEDOR, ADMIN,
  };
};

module.exports.abrirSesion = abrirSesion;
module.exports.cerrarSesion = cerrarSesion;
module.exports.revocar = revocar;
module.exports.cargarCerradas = cargarCerradas;
module.exports.leerToken = leerToken;
