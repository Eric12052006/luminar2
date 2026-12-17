// Usuarios: registro, ingreso, perfil y recuperación de contraseña.
const crypto = require('crypto');
const { entero, enteroPositivo } = require('../utils/valores');
const express = require('express');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { enviarCorreo, escapar, baseUrl } = require('../utils/envios');
const config = require('../config');
const subida = require('../middleware/subida');
const { tipoDe, guardarImagen, borrarImagen, MENSAJE_FORMATO } = require('../utils/imagenes');
const { abrirSesion, cerrarSesion, revocar, leerToken } = require('../middleware/acceso');
const { normalizarCorreo, correoValido, porCorreo } = require('../utils/correo');
const { CATALOGO, PREDETERMINADOS, guardable, efectivos } = require('../utils/permisos');
const { actorDe } = require('../utils/historial');
const bitacora = require('../utils/bitacora');
const consentimiento = require('../utils/consentimiento');
const segundoFactor = require('../utils/segundoFactor');
const google = require('../utils/google');
const { huellaDeClave } = require('../utils/huella');

const CLAVE_VALIDA = (c) => typeof c === 'string' && c.length >= 8 && c.length <= 128 && /[A-Za-z]/.test(c) && /\d/.test(c);
const MENSAJE_CLAVE = 'La contraseña debe tener entre 8 y 128 caracteres, con letras y números';
const MENSAJE_RECUPERACION = 'Si el correo está registrado, te enviamos un enlace para cambiar tu contraseña';
const VIGENCIA_CODIGO_MS = 15 * 60 * 1000;
const INTENTOS_MAXIMOS = 5;
// Segundo paso del ingreso: 5 intentos y luego 15 minutos de espera.
const FALLOS_2FA = 5;
const BLOQUEO_2FA_MS = 15 * 60 * 1000;

// Pedir enlaces de recuperación: 5 por IP cada 15 minutos.
const limiteRecuperacion = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: enteroPositivo(process.env.LIMITE_RECUPERACION, 5),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Pediste demasiados enlaces. Espera 15 minutos e inténtalo de nuevo.' },
});

module.exports = (models) => {
  const router = express.Router();
  const { User, Role, Client, Order, Cart, Wishlist, CodigoRecuperacion, CodigoRespaldo, Direccion, sequelize } = models;
  const recortar = (valor, largo) => (typeof valor === 'string' ? valor.trim().slice(0, largo) : '');
  const { Op } = require('sequelize');
  // Lo que nunca sale por la API: la contraseña, el enlace de confirmación y todo lo interno de la verificación en dos pasos.
  const INTERNOS = ['contrasena', 'verificacion_hash', 'verificacion_vence', 'totp_secreto', 'totp_ultimo_paso', 'totp_fallos', 'totp_bloqueo', 'google_sub'];
  const sinClave = { exclude: INTERNOS };

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: config.EMAIL_USER, pass: config.EMAIL_PASS },
  });
  // Los códigos de recuperación viven en la tabla CodigosRecuperacion, cifrados: un reinicio del servidor no los pierde
  // ni devuelve los intentos fallidos. Hay uno por correo; pedir otro reemplaza el anterior.
  const cifrar = (codigo) => crypto.createHash('sha256').update(String(codigo)).digest('hex');

  // Lo que recibe el navegador al entrar. La sesión ya quedó en la cookie; esto sirve para armar las pantallas.
  async function respuestaDeIngreso(user, token) {
    // Las pantallas de cliente necesitan el identificador de su ficha de cliente.
    const ficha = user.rol_id === 1 ? await Client.findOne({ where: porCorreo(user.correo_electronico) }) : null;
    return {
      token,
      cliente_id: ficha ? ficha.cliente_id : undefined,
      usuario_id: user.usuario_id,
      rol_id: user.rol_id,
      permisos: efectivos(user.rol_id, user.permisos),
      nombre: user.nombre,
      correo_electronico: user.correo_electronico,
      estado: user.estado,
    };
  }

  // Revisa el código del segundo paso: el de la app de autenticación o uno de respaldo. Cada intento se cuenta ANTES de mirar
  // el código (no después), así ni muchas peticiones a la vez pasan de 5 intentos; al quinto fallo se bloquea 15 minutos.
  async function comprobarCodigo(user, codigo) {
    const texto = typeof codigo === 'string' ? codigo.trim() : '';
    if (!texto) return { ok: false, status: 400, message: 'Escribe el código de verificación' };
    const id = user.usuario_id;
    // Un bloqueo que ya pasó se borra, y con él los fallos.
    await User.update({ totp_fallos: 0, totp_bloqueo: null }, { where: { usuario_id: id, totp_bloqueo: { [Op.lt]: new Date() } } });
    const [reservados] = await User.update(
      { totp_fallos: sequelize.literal('totp_fallos + 1') },
      { where: { usuario_id: id, totp_bloqueo: null, totp_fallos: { [Op.lt]: FALLOS_2FA } } },
    );
    if (reservados !== 1) return { ok: false, status: 429, message: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.' };

    let acierto = false; let respaldo = false;
    if (segundoFactor.esCodigoDeRespaldo(texto)) {
      acierto = respaldo = await segundoFactor.usarCodigo(models, id, texto);
    } else {
      let secreto = null;
      try { secreto = segundoFactor.descifrarSecreto(user.totp_secreto); } catch (error) {
        console.error(`No se pudo leer el secreto de la verificación en dos pasos de la cuenta ${id} (¿cambió CLAVE_2FA o JWT_SECRET?). Puede entrar con un código de respaldo; el administrador puede quitar la verificación.`);
      }
      const paso = secreto ? segundoFactor.verificar(secreto, texto, { ultimoPaso: user.totp_ultimo_paso }) : null;
      if (paso !== null) {
        // Si otra petición ya gastó ese mismo paso, esta no entra.
        const [gastados] = await User.update({ totp_ultimo_paso: paso }, { where: { usuario_id: id, [Op.or]: [{ totp_ultimo_paso: null }, { totp_ultimo_paso: { [Op.lt]: paso } }] } });
        acierto = gastados === 1;
      }
    }
    if (acierto) {
      await User.update({ totp_fallos: 0, totp_bloqueo: null }, { where: { usuario_id: id } });
      return { ok: true, respaldo };
    }
    // Quinto fallo: queda bloqueado. Es una sola orden, así que da igual quién llegue primero.
    await User.update({ totp_bloqueo: new Date(Date.now() + BLOQUEO_2FA_MS) }, { where: { usuario_id: id, totp_bloqueo: null, totp_fallos: { [Op.gte]: FALLOS_2FA } } });
    const bloqueado = await User.count({ where: { usuario_id: id, totp_bloqueo: { [Op.ne]: null } } });
    return bloqueado
      ? { ok: false, status: 429, message: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.' }
      : { ok: false, status: 401, message: 'Código incorrecto o ya usado' };
  }

  // ---------- Ingreso con Google (solo clientes) ----------
  const esUnicidad = (error) => !!error && error.name === 'SequelizeUniqueConstraintError';

  // Cuenta de cliente creada desde Google: ya con el correo confirmado (lo confirmó Google), con su ficha y con la constancia
  // de que aceptó las políticas. Su contraseña es un valor al azar que nadie conoce: entra por Google, o pide una nueva con «¿Olvidaste tu contraseña?».
  async function crearCuentaDeGoogle(persona) {
    const claveInutilizable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    return sequelize.transaction(async (transaction) => {
      const user = await User.create({
        nombre: persona.nombre,
        apellido: persona.apellido,
        correo_electronico: persona.correo,
        contrasena: claveInutilizable,
        rol_id: 1,
        permisos: null,
        fecha_registro: new Date(),
        estado: 'activo',
        correo_verificado: true,
        google_sub: persona.sub,
      }, { transaction });
      // Si la tienda ya tenía una ficha con ese correo (una venta en mostrador, por ejemplo), se usa esa.
      const ficha = await Client.findOne({ where: porCorreo(persona.correo), transaction })
        || await Client.create({ nombre: persona.nombre, apellido: persona.apellido, correo_electronico: persona.correo, telefono: null, direccion: null, fecha_registro: new Date() }, { transaction });
      await consentimiento.registrar(models, { usuario_id: user.usuario_id, cliente_id: ficha.cliente_id, correo: persona.correo, origen: 'google' }, transaction);
      return user;
    });
  }

  // La pantalla de ingreso pregunta si hay botón de Google y con qué ID de cliente (no es un secreto).
  router.get('/google/config', (req, res) => res.json({ client_id: config.GOOGLE_CLIENT_ID || null }));

  router.post('/google', async (req, res) => {
    try {
      if (!google.activo()) return res.status(404).json({ message: 'El ingreso con Google no está activado' });
      if (typeof req.body.credential !== 'string' || !req.body.credential) return res.status(400).json({ message: 'Falta la credencial de Google' });
      let persona;
      try {
        persona = await google.verificarCredencial(req.body.credential);
      } catch (error) {
        if (!(error instanceof google.ErrorGoogle)) throw error;
        if (error.codigo === 'servicio') {
          console.error(error.message);
          return res.status(503).json({ message: 'No pudimos comunicarnos con Google. Inténtalo de nuevo en un momento.' });
        }
        // Sin pistas sobre qué falló: quien prueba credenciales falsas no debe aprender nada.
        return res.status(401).json({ message: 'No pudimos verificar tu cuenta de Google. Inténtalo de nuevo.' });
      }

      let user = await User.findOne({ where: { google_sub: persona.sub } });
      let nuevo = false;
      if (!user) {
        // Un correo que ya tiene cuenta con contraseña no se une solo a Google: quien tenga el correo ingresa con su contraseña.
        if (await User.findOne({ where: porCorreo(persona.correo) })) {
          return res.status(409).json({ message: 'Ya existe una cuenta con ese correo. Ingresa con tu contraseña.' });
        }
        // Una cuenta nueva exige aceptar las políticas de forma expresa: sin eso solo se responde quién es y no se crea nada.
        if (req.body.acepta_politicas !== true) {
          return res.json({ requiere_aceptacion: true, correo_electronico: persona.correo, nombre: persona.nombre });
        }
        try {
          user = await crearCuentaDeGoogle(persona);
          nuevo = true;
        } catch (error) {
          if (!esUnicidad(error)) throw error;
          // Otra pulsación (o pestaña) acaba de crearla: se entra con esa. Si no es la misma persona, el correo ya estaba tomado.
          user = await User.findOne({ where: { google_sub: persona.sub } });
          if (!user) return res.status(409).json({ message: 'Ya existe una cuenta con ese correo. Ingresa con tu contraseña.' });
        }
      }
      if (user.rol_id !== 1) return res.status(403).json({ message: 'El ingreso con Google es solo para clientes. Ingresa con tu correo y tu contraseña.' });
      if (user.estado !== 'activo') return res.status(403).json({ message: 'Tu cuenta está inactiva. Contacta a la tienda.' });
      const token = abrirSesion(res, user);
      await user.update({ ultimo_acceso: new Date() });
      const cuerpo = await respuestaDeIngreso(user, token);
      res.status(nuevo ? 201 : 200).json(nuevo ? { ...cuerpo, nuevo: true } : cuerpo);
    } catch (error) {
      console.error('Error en el ingreso con Google:', error);
      res.status(500).json({ message: 'No se pudo ingresar con Google' });
    }
  });

  // ---------- Ingreso y salida ----------
  router.post('/login', async (req, res) => {
    try {
      const correo = normalizarCorreo(req.body.correo_electronico);
      const { contrasena } = req.body;
      if (!correo || typeof contrasena !== 'string' || !contrasena) {
        return res.status(400).json({ message: 'Escribe tu correo y tu contraseña' });
      }
      const user = await User.findOne({ where: porCorreo(correo) });
      // Mismo mensaje si el correo no existe o la contraseña falla, para no revelar qué cuentas existen.
      if (!user || !(await bcrypt.compare(String(contrasena), user.contrasena))) {
        return res.status(401).json({ message: 'Correo electrónico o contraseña incorrectos' });
      }
      if (user.estado !== 'activo') {
        return res.status(403).json({ message: 'Tu cuenta está inactiva. Contacta a la tienda.' });
      }
      // Se avisa solo a quien ya acertó la contraseña, para no revelar qué cuentas existen.
      if (!user.correo_verificado) {
        return res.status(403).json({ message: 'Confirma tu correo para ingresar: te enviamos un enlace. Si no lo encuentras, pide otro.', sin_verificar: true });
      }
      // Con la verificación en dos pasos activa, la contraseña sola no abre sesión: se entrega un ticket de 5 minutos para el segundo paso.
      if (user.totp_activo) return res.json({ requiere_2fa: true, ticket: segundoFactor.crearTicket(user) });
      const token = abrirSesion(res, user);
      await user.update({ ultimo_acceso: new Date() });
      res.json(await respuestaDeIngreso(user, token));
    } catch (error) {
      console.error('Error en login:', error);
      res.status(500).json({ message: 'Error al iniciar sesión' });
    }
  });

  // Segundo paso del ingreso del personal: el ticket que dio la contraseña y el código de la app (o uno de respaldo).
  router.post('/login/2fa', async (req, res) => {
    try {
      const vencido = () => res.status(401).json({ message: 'La verificación venció. Ingresa de nuevo con tu contraseña.', vencido: true });
      const ticket = segundoFactor.leerTicket(req.body.ticket);
      if (!ticket) return vencido();
      const user = await User.findByPk(ticket.usuario_id);
      // El ticket vale solo mientras la contraseña sea la misma con la que se pidió.
      if (!user || ticket.pv !== huellaDeClave(user.contrasena) || !user.totp_activo) return vencido();
      if (user.estado !== 'activo') return res.status(403).json({ message: 'Tu cuenta está inactiva. Contacta a la tienda.' });
      const resultado = await comprobarCodigo(user, req.body.codigo);
      if (!resultado.ok) return res.status(resultado.status).json({ message: resultado.message });
      const token = abrirSesion(res, user);
      await user.update({ ultimo_acceso: new Date() });
      const cuerpo = await respuestaDeIngreso(user, token);
      // Quien entra con un código de respaldo debe saber cuántos le quedan.
      if (resultado.respaldo) cuerpo.codigos_restantes = await segundoFactor.restantes(models, user.usuario_id);
      res.json(cuerpo);
    } catch (error) {
      console.error('Error en el segundo paso del ingreso:', error);
      res.status(500).json({ message: 'No se pudo verificar el código' });
    }
  });

  router.post('/logout', async (req, res) => {
    await revocar(leerToken(req));
    cerrarSesion(res);
    res.json({ message: 'Sesión cerrada' });
  });

  // ---------- Registro ----------
  router.post('/', async (req, res) => {
    try {
      const { contrasena, rol_id } = req.body;
      const nombre = typeof req.body.nombre === 'string' ? req.body.nombre.trim().slice(0, 100) : '';
      const apellido = typeof req.body.apellido === 'string' ? req.body.apellido.trim().slice(0, 100) : '';
      const correo_electronico = normalizarCorreo(req.body.correo_electronico);
      if (!nombre || !correo_electronico || typeof contrasena !== 'string' || !contrasena) {
        return res.status(400).json({ message: 'Nombre, correo y contraseña son requeridos' });
      }
      // Quien se registra solo (sin sesión de personal) debe aceptar las políticas.
      const esPersonal = !!req.usuario && [2, 3].includes(req.usuario.rol_id);
      if (!esPersonal && req.body.acepta_politicas !== true) {
        return res.status(400).json({ message: 'Debes aceptar las políticas para crear tu cuenta' });
      }
      if (!CLAVE_VALIDA(contrasena)) return res.status(400).json({ message: MENSAJE_CLAVE });
      if (!correoValido(correo_electronico)) {
        return res.status(400).json({ message: 'El correo electrónico no es válido' });
      }
      if (await User.findOne({ where: porCorreo(correo_electronico) })) {
        return res.status(400).json({ message: 'El correo electrónico ya está registrado' });
      }
      // Un nivel de acceso que no existe dejaría la cuenta sin permisos: solo llega uno real (y únicamente de un administrador).
      if (rol_id && !(await Role.findByPk(rol_id))) return res.status(400).json({ message: 'El nivel de acceso elegido no existe' });
      if (req.body.permisos !== undefined && !Array.isArray(req.body.permisos)) return res.status(400).json({ message: 'Los permisos deben ser una lista' });
      // La cuenta, su ficha de cliente y la constancia de que aceptó las políticas se guardan juntas: o quedan las tres o ninguna.
      const passwordHash = await bcrypt.hash(contrasena, 10);
      const { user, ficha } = await sequelize.transaction(async (transaction) => {
        // Solo estos campos; el rol llega únicamente si quien crea la cuenta es administrador (lo filtra server.js).
        const user = await User.create({
          nombre,
          apellido,
          correo_electronico,
          contrasena: passwordHash,
          rol_id: rol_id || 1,
          // Los permisos solo cuentan para el personal del panel (nivel 2); el filtro de server.js los quita si no escribe un administrador.
          permisos: (rol_id || 1) === 2 ? guardable(req.body.permisos) : null,
          fecha_registro: new Date(),
          estado: 'activo',
          // Quien se registra solo debe confirmar su correo; las cuentas que crea el personal quedan confirmadas.
          correo_verificado: !(config.VERIFICAR_CORREO && !req.usuario),
        }, { transaction });
        // La ficha de cliente se crea aquí cuando el formulario trae sus datos de contacto (sin sesión abierta todavía no podría crearla ella misma).
        // Si la tienda ya tenía una ficha con ese correo, se usa esa.
        let ficha = null;
        if (user.rol_id === 1 && typeof req.body.telefono === 'string') {
          ficha = await Client.findOne({ where: porCorreo(correo_electronico), transaction })
            || await Client.create({ nombre, apellido, correo_electronico, telefono: recortar(req.body.telefono, 15) || null, direccion: recortar(req.body.direccion, 500) || null, fecha_registro: new Date() }, { transaction });
        }
        // Quien marcó la casilla al registrarse acepta por sí misma; si el personal crea la cuenta de un cliente y lo indica, queda dicho quién lo anotó.
        if (user.rol_id === 1 && req.body.acepta_politicas === true) {
          await consentimiento.registrar(models, {
            usuario_id: user.usuario_id,
            cliente_id: ficha ? ficha.cliente_id : null,
            correo: correo_electronico,
            origen: esPersonal ? 'mostrador' : 'registro',
            responsable: esPersonal ? actorDe(req).responsable : null,
          }, transaction);
        }
        if (esPersonal) {
          await bitacora.anotar(models, req, { accion: 'usuario.crear', entidad_id: user.usuario_id, resumen: `Creó la cuenta de ${bitacora.nombreDe(user)}`, detalle: bitacora.diferencias('usuario', null, user.toJSON()) }, transaction);
        }
        return { user, ficha };
      });
      const cliente_id = ficha ? ficha.cliente_id : undefined;
      if (!user.correo_verificado) {
        await enviarEnlaceDeConfirmacion(user);
        return res.status(201).json({ ...publico(user), cliente_id, verificar: true, message: 'Te enviamos un enlace para confirmar tu correo. Ábrelo y luego ingresa.' });
      }
      // Quien se registra queda con la sesión iniciada; si un administrador crea la cuenta, conserva la suya.
      const token = req.usuario ? undefined : abrirSesion(res, user);
      const respuesta = publico(user);
      res.status(201).json({ ...respuesta, cliente_id, token });
    } catch (error) {
      console.error('Error en registro:', error);
      res.status(500).json({ message: 'Error al crear usuario' });
    }
  });

  // ---------- Confirmar el correo ----------
  const VIGENCIA_VERIFICACION_MS = 48 * 60 * 60 * 1000;
  // Genera un enlace nuevo (el anterior deja de valer), guarda solo su huella y lo manda por correo.
  async function enviarEnlaceDeConfirmacion(user) {
    const token = crypto.randomBytes(24).toString('hex');
    await user.update({ verificacion_hash: cifrar(token), verificacion_vence: new Date(Date.now() + VIGENCIA_VERIFICACION_MS) });
    const enlace = `${baseUrl()}/verificar-correo?email=${encodeURIComponent(user.correo_electronico)}&token=${token}`;
    await enviarCorreo({
      para: user.correo_electronico,
      asunto: 'Confirma tu correo en Luminar',
      texto: `Confirma tu correo para activar tu cuenta (el enlace vale 48 horas): ${enlace}`,
      html: `<p>Hola ${escapar(user.nombre)}, gracias por crear tu cuenta en Luminar.</p>
             <p><a href="${enlace}">Confirmar mi correo</a> (el enlace vale 48 horas)</p>
             <p>Si no creaste esta cuenta, ignora este mensaje.</p>`,
    });
  }

  router.post('/verificar-correo', async (req, res) => {
    try {
      const correo = normalizarCorreo(req.body.correo_electronico);
      const { token } = req.body;
      const invalido = () => res.status(400).json({ message: 'El enlace no es válido o ya venció. Pide uno nuevo.' });
      if (!correo || typeof token !== 'string' || !token.trim()) return invalido();
      const user = await User.findOne({ where: porCorreo(correo) });
      if (!user || !user.verificacion_hash || !user.verificacion_vence || Date.now() > user.verificacion_vence.getTime()) return invalido();
      if (!crypto.timingSafeEqual(Buffer.from(cifrar(token.trim())), Buffer.from(user.verificacion_hash))) return invalido();
      await user.update({ correo_verificado: true, verificacion_hash: null, verificacion_vence: null });
      res.json({ message: 'Correo confirmado. Ya puedes ingresar.' });
    } catch (error) {
      console.error('Error al confirmar el correo:', error);
      res.status(500).json({ message: 'No se pudo confirmar el correo' });
    }
  });

  router.post('/reenviar-verificacion', limiteRecuperacion, async (req, res) => {
    const respuesta = { message: 'Si la cuenta está pendiente de confirmar, te enviamos un enlace nuevo.' };
    try {
      const correo = normalizarCorreo(req.body.correo_electronico);
      const user = correo ? await User.findOne({ where: porCorreo(correo) }) : null;
      if (user && !user.correo_verificado) await enviarEnlaceDeConfirmacion(user);
    } catch (error) {
      console.error('Error al reenviar la confirmación:', error.message);
    }
    // Misma respuesta exista o no la cuenta, para no revelar quién está registrado.
    res.json(respuesta);
  });

  // ---------- Consulta ----------
  // Lo que se muestra de una cuenta: sin la contraseña y con los permisos que realmente tiene.
  function publico(user) {
    const datos = user.toJSON();
    for (const campo of INTERNOS) delete datos[campo];
    datos.permisos = efectivos(datos.rol_id, user.permisos);
    return datos;
  }

  // Lista de permisos que se pueden dar (para la pantalla de Usuarios) y los de la cuenta actual.
  router.get('/permisos/catalogo', (req, res) => {
    if (req.usuario.rol_id !== 3) return res.status(403).json({ message: 'No tienes permiso para esta acción' });
    res.json({ catalogo: CATALOGO, predeterminados: PREDETERMINADOS });
  });
  router.get('/yo/permisos', (req, res) => {
    res.json({ usuario_id: req.usuario.usuario_id, rol_id: req.usuario.rol_id, permisos: req.usuario.permisos });
  });

  // ---------- Verificación en dos pasos (solo personal del panel) ----------
  const esPersonal = (req) => [2, 3].includes(req.usuario.rol_id);
  const SOLO_PERSONAL = 'La verificación en dos pasos es para el personal del panel';
  const FALTA_CLAVE = 'La contraseña no es correcta';
  const contrasenaCorrecta = async (user, contrasena) => typeof contrasena === 'string' && contrasena !== '' && bcrypt.compare(contrasena, user.contrasena);
  const quitarSegundoFactor = { totp_activo: false, totp_secreto: null, totp_ultimo_paso: null, totp_fallos: 0, totp_bloqueo: null };

  router.get('/yo/2fa', async (req, res) => {
    try {
      if (!esPersonal(req)) return res.json({ personal: false, activo: false, codigos_restantes: 0 });
      const user = await User.findByPk(req.usuario.usuario_id, { attributes: ['usuario_id', 'totp_activo'] });
      res.json({ personal: true, activo: !!user.totp_activo, codigos_restantes: user.totp_activo ? await segundoFactor.restantes(models, user.usuario_id) : 0 });
    } catch (error) {
      console.error('Error al consultar la verificación en dos pasos:', error);
      res.status(500).json({ message: 'No se pudo consultar la verificación en dos pasos' });
    }
  });

  // Paso 1: con la contraseña, se genera un secreto nuevo y se muestra para la app (código QR o texto). Todavía no está activa.
  router.post('/2fa/preparar', async (req, res) => {
    try {
      if (!esPersonal(req)) return res.status(403).json({ message: SOLO_PERSONAL });
      const user = await User.findByPk(req.usuario.usuario_id);
      if (!(await contrasenaCorrecta(user, req.body.contrasena))) return res.status(400).json({ message: FALTA_CLAVE });
      if (user.totp_activo) return res.status(409).json({ message: 'La verificación en dos pasos ya está activada' });
      const secreto = segundoFactor.nuevoSecreto();
      await user.update({ totp_secreto: segundoFactor.cifrarSecreto(secreto), totp_ultimo_paso: null, totp_fallos: 0, totp_bloqueo: null });
      const uri = segundoFactor.uriOtpauth({ secreto, cuenta: user.correo_electronico });
      res.json({ secreto, uri, qr: segundoFactor.qrComoImagen(uri) });
    } catch (error) {
      console.error('Error al preparar la verificación en dos pasos:', error);
      res.status(500).json({ message: 'No se pudo preparar la verificación en dos pasos' });
    }
  });

  // Paso 2: el primer código de la app confirma que quedó bien configurada. Entrega los códigos de respaldo (se muestran una sola vez).
  router.post('/2fa/activar', async (req, res) => {
    try {
      if (!esPersonal(req)) return res.status(403).json({ message: SOLO_PERSONAL });
      const user = await User.findByPk(req.usuario.usuario_id);
      if (user.totp_activo) return res.status(409).json({ message: 'La verificación en dos pasos ya está activada' });
      if (!user.totp_secreto) return res.status(400).json({ message: 'Primero genera el código QR' });
      const paso = segundoFactor.verificar(segundoFactor.descifrarSecreto(user.totp_secreto), req.body.codigo);
      if (paso === null) return res.status(400).json({ message: 'El código no coincide. Revisa que la hora de tu celular esté en automático e inténtalo de nuevo.' });
      const codigos = await sequelize.transaction(async (transaction) => {
        await user.update({ totp_activo: true, totp_ultimo_paso: paso, totp_fallos: 0, totp_bloqueo: null }, { transaction });
        const nuevos = await segundoFactor.guardarCodigos(models, user.usuario_id, transaction);
        await bitacora.anotar(models, req, { accion: 'usuario.2fa_activar', entidad_id: user.usuario_id, resumen: 'Activó la verificación en dos pasos' }, transaction);
        return nuevos;
      });
      res.json({ activo: true, codigos });
    } catch (error) {
      console.error('Error al activar la verificación en dos pasos:', error);
      res.status(500).json({ message: 'No se pudo activar la verificación en dos pasos' });
    }
  });

  // Quitar la verificación o pedir códigos de respaldo nuevos exige la contraseña y un código (de la app o de respaldo).
  const conCodigo = (accion) => async (req, res) => {
    try {
      if (!esPersonal(req)) return res.status(403).json({ message: SOLO_PERSONAL });
      const user = await User.findByPk(req.usuario.usuario_id);
      if (!user.totp_activo) return res.status(400).json({ message: 'No tienes la verificación en dos pasos activada' });
      if (!(await contrasenaCorrecta(user, req.body.contrasena))) return res.status(400).json({ message: FALTA_CLAVE });
      const resultado = await comprobarCodigo(user, req.body.codigo);
      if (!resultado.ok) return res.status(resultado.status).json({ message: resultado.message });
      res.json(await accion(user, req));
    } catch (error) {
      console.error('Error en la verificación en dos pasos:', error);
      res.status(500).json({ message: 'No se pudo completar la acción' });
    }
  };

  router.post('/2fa/desactivar', conCodigo((user, req) => sequelize.transaction(async (transaction) => {
    await user.update(quitarSegundoFactor, { transaction });
    await CodigoRespaldo.destroy({ where: { usuario_id: user.usuario_id }, transaction });
    await bitacora.anotar(models, req, { accion: 'usuario.2fa_desactivar', entidad_id: user.usuario_id, resumen: 'Desactivó la verificación en dos pasos' }, transaction);
    return { activo: false };
  })));

  router.post('/2fa/codigos', conCodigo((user, req) => sequelize.transaction(async (transaction) => {
    const codigos = await segundoFactor.guardarCodigos(models, user.usuario_id, transaction);
    await bitacora.anotar(models, req, { accion: 'usuario.2fa_codigos', entidad_id: user.usuario_id, resumen: 'Generó códigos de respaldo nuevos' }, transaction);
    return { codigos };
  })));

  // Quien perdió el celular y los códigos de respaldo: un administrador le quita la verificación (y queda anotado).
  router.post('/:id/2fa/reiniciar', async (req, res) => {
    try {
      if (req.usuario.rol_id !== 3) return res.status(403).json({ message: 'No tienes permiso para esta acción' });
      const user = await User.findByPk(req.params.id);
      if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });
      if (user.usuario_id === req.usuario.usuario_id) return res.status(400).json({ message: 'Para quitar la tuya usa «Desactivar», con tu contraseña y un código' });
      if (!user.totp_activo && !user.totp_secreto) return res.status(400).json({ message: 'Esa cuenta no tiene verificación en dos pasos' });
      await sequelize.transaction(async (transaction) => {
        await user.update(quitarSegundoFactor, { transaction });
        await CodigoRespaldo.destroy({ where: { usuario_id: user.usuario_id }, transaction });
        await bitacora.anotar(models, req, { accion: 'usuario.2fa_reiniciar', entidad_id: user.usuario_id, resumen: `Quitó la verificación en dos pasos de ${bitacora.nombreDe(user)}` }, transaction);
      });
      res.json({ message: 'Verificación en dos pasos quitada' });
    } catch (error) {
      console.error('Error al quitar la verificación en dos pasos:', error);
      res.status(500).json({ message: 'No se pudo quitar la verificación en dos pasos' });
    }
  });

  router.get('/', async (req, res) => {
    try {
      const cuentas = (await User.findAll({ include: [{ model: Role, attributes: ['nombre_rol'] }], attributes: sinClave })).map(publico);
      // Qué políticas aceptó cada cliente (el personal no aplica). Una cuenta puede tener la aceptación en su ficha de cliente.
      const fichas = await Client.findAll({ attributes: ['cliente_id', 'correo_electronico'], raw: true });
      const fichaPorCorreo = new Map(fichas.map((f) => [normalizarCorreo(f.correo_electronico), f.cliente_id]));
      const vigentes = await consentimiento.vigentesDe(models, cuentas.filter((c) => c.rol_id === 1).map((c) => ({
        clave: c.usuario_id, usuario_id: c.usuario_id, cliente_id: fichaPorCorreo.get(normalizarCorreo(c.correo_electronico)) || null,
      })));
      res.json(cuentas.map((c) => (c.rol_id === 1 ? { ...c, consentimiento: vigentes.get(c.usuario_id) } : c)));
    } catch (error) {
      console.error('Error al obtener usuarios:', error);
      res.status(500).json({ message: 'Error al obtener usuarios' });
    }
  });

  router.get('/:id', async (req, res) => {
    try {
      const user = await User.findByPk(req.params.id, { include: [{ model: Role, attributes: ['nombre_rol'] }], attributes: sinClave });
      if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });
      res.json(publico(user));
    } catch (error) {
      console.error('Error al obtener usuario:', error);
      res.status(500).json({ message: 'Error al obtener usuario' });
    }
  });

  // Comprueba la contraseña actual de quien tiene la sesión abierta (antes de permitirle cambiarla).
  router.post('/verify-password', async (req, res) => {
    try {
      const user = await User.findByPk(req.usuario.usuario_id);
      const contrasena = req.body.contrasenaActual;
      const esValida = !!user && typeof contrasena === 'string' && await bcrypt.compare(contrasena, user.contrasena);
      res.json({ esValida });
    } catch (error) {
      console.error('Error al verificar la contraseña:', error);
      res.status(500).json({ message: 'No se pudo verificar la contraseña' });
    }
  });

  // ---------- Perfil ----------
  // Debe quedar siempre al menos un administrador activo.
  const hayOtroAdministrador = async (excluirId) =>
    (await User.count({ where: { rol_id: 3, estado: 'activo', usuario_id: { [Op.ne]: excluirId } } })) > 0;

  router.post('/:id', async (req, res) => {
    try {
      const user = await User.findByPk(req.params.id);
      if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

      const cambios = {};
      for (const campo of ['nombre', 'apellido']) {
        if (typeof req.body[campo] === 'string' && req.body[campo].trim()) cambios[campo] = req.body[campo].trim().slice(0, 100);
      }
      // Cambiar el correo: la ficha de cliente de la cuenta cambia con ella, para no perder carrito ni pedidos.
      let ficha = null;
      if (req.body.correo_electronico) {
        const nuevo = normalizarCorreo(req.body.correo_electronico);
        if (nuevo !== normalizarCorreo(user.correo_electronico)) {
          if (!correoValido(nuevo)) return res.status(400).json({ message: 'El correo electrónico no es válido' });
          const repetido = await User.findOne({ where: { [Op.and]: [porCorreo(nuevo), { usuario_id: { [Op.ne]: user.usuario_id } }] } });
          if (repetido) return res.status(400).json({ message: 'El correo electrónico ya está registrado' });
          ficha = await Client.findOne({ where: porCorreo(user.correo_electronico) });
          const fichaAjena = await Client.findOne({ where: porCorreo(nuevo) });
          if (fichaAjena && (!ficha || fichaAjena.cliente_id !== ficha.cliente_id)) {
            return res.status(400).json({ message: 'Ese correo ya pertenece a otro cliente' });
          }
          cambios.correo_electronico = nuevo;
        }
      }
      if (req.body.Antigua_contrasena && req.body.nueva_contrasena) {
        // 400 y no 401: la sesión sigue vigente, solo que la contraseña escrita no coincide.
        if (!(await bcrypt.compare(String(req.body.Antigua_contrasena), user.contrasena))) {
          return res.status(400).json({ message: 'La contraseña actual no es correcta' });
        }
        if (!CLAVE_VALIDA(req.body.nueva_contrasena)) return res.status(400).json({ message: MENSAJE_CLAVE });
        cambios.contrasena = await bcrypt.hash(req.body.nueva_contrasena, 10);
      }
      // Solo un administrador cambia el rol o el estado de una cuenta, y nunca deja la tienda sin administrador.
      if (req.usuario.rol_id === 3) {
        const esMiCuenta = user.usuario_id === req.usuario.usuario_id;
        if (req.body.rol_id !== undefined && entero(req.body.rol_id) !== user.rol_id) {
          const rolNuevo = entero(req.body.rol_id);
          if (esMiCuenta) return res.status(400).json({ message: 'No puedes cambiar tu propio nivel de acceso' });
          if (!Number.isInteger(rolNuevo) || !(await Role.findByPk(rolNuevo))) return res.status(400).json({ message: 'El nivel de acceso elegido no existe' });
          if (user.rol_id === 3 && !(await hayOtroAdministrador(user.usuario_id))) {
            return res.status(400).json({ message: 'Debe quedar al menos un administrador activo' });
          }
          cambios.rol_id = rolNuevo;
          // Los permisos solo valen para el personal del panel (nivel 2).
          if (rolNuevo !== 2) cambios.permisos = null;
        }
        if (req.body.permisos !== undefined) {
          if (esMiCuenta) return res.status(400).json({ message: 'No puedes cambiar tus propios permisos' });
          if (!Array.isArray(req.body.permisos)) return res.status(400).json({ message: 'Los permisos deben ser una lista' });
          if ((cambios.rol_id || user.rol_id) !== 2) return res.status(400).json({ message: 'Solo el personal del panel tiene permisos por separado' });
          cambios.permisos = guardable(req.body.permisos);
        }
        if (['activo', 'inactivo', 'suspendido'].includes(req.body.estado) && req.body.estado !== user.estado) {
          if (req.body.estado !== 'activo') {
            if (esMiCuenta) return res.status(400).json({ message: 'No puedes desactivar tu propia cuenta' });
            if (user.rol_id === 3 && !(await hayOtroAdministrador(user.usuario_id))) {
              return res.status(400).json({ message: 'Debe quedar al menos un administrador activo' });
            }
          }
          cambios.estado = req.body.estado;
        }
      }

      const antes = user.toJSON();
      await sequelize.transaction(async (transaction) => {
        await user.update(cambios, { transaction });
        if (ficha && cambios.correo_electronico) await ficha.update({ correo_electronico: cambios.correo_electronico }, { transaction });
        // Todo lo que hace el personal queda anotado. Un cliente en su propia cuenta solo deja huella si toca la seguridad (contraseña o correo).
        const detalle = bitacora.diferencias('usuario', antes, user.toJSON());
        const seguridad = !!detalle && ['contrasena', 'correo_electronico', 'rol_id', 'permisos', 'estado'].some((campo) => campo in detalle);
        if (detalle && (bitacora.esPersonal(req) || seguridad)) {
          const soloClave = Object.keys(detalle).join() === 'contrasena' && req.usuario.usuario_id === user.usuario_id;
          await bitacora.anotar(models, req, { accion: 'usuario.editar', entidad_id: user.usuario_id, resumen: soloClave ? 'Cambió su contraseña' : `Editó la cuenta de ${bitacora.nombreDe(user)}`, detalle }, transaction);
        }
      });
      // Al cambiar su propia contraseña se cierran las demás sesiones; esta se renueva para no sacar a la persona.
      if (cambios.contrasena && req.usuario.usuario_id === user.usuario_id) {
        await revocar(leerToken(req));
        await user.reload();
        abrirSesion(res, user);
      }
      res.json(publico(await User.findByPk(user.usuario_id, { include: [{ model: Role, attributes: ['nombre_rol'] }], attributes: sinClave })));
    } catch (error) {
      console.error('Error al actualizar usuario:', error);
      res.status(500).json({ message: 'Error al actualizar usuario' });
    }
  });

  router.delete('/:id', async (req, res) => {
    try {
      if (String(req.params.id) === String(req.usuario.usuario_id)) {
        return res.status(400).json({ message: 'No puedes eliminar tu propia cuenta' });
      }
      const user = await User.findByPk(req.params.id);
      if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });
      if (user.rol_id === 3 && !(await hayOtroAdministrador(user.usuario_id))) {
        return res.status(400).json({ message: 'Debe quedar al menos un administrador activo' });
      }
      const ventas = await Order.count({ where: { usuario_id: user.usuario_id } });
      if (ventas) {
        return res.status(409).json({ message: `No se puede eliminar: registró ${ventas} ${ventas === 1 ? 'venta' : 'ventas'}. Desactiva la cuenta en su lugar.` });
      }
      const antes = user.toJSON();
      await sequelize.transaction(async (transaction) => {
        const ficha = await Client.findOne({ where: porCorreo(user.correo_electronico), transaction });
        // Las direcciones guardadas se van siempre con la cuenta: los pedidos ya copiaron la suya y no las necesitan.
        if (ficha) await Direccion.destroy({ where: { cliente_id: ficha.cliente_id }, transaction });
        await CodigoRespaldo.destroy({ where: { usuario_id: user.usuario_id }, transaction });
        await user.destroy({ transaction });
        await bitacora.anotar(models, req, { accion: 'usuario.eliminar', entidad_id: antes.usuario_id, resumen: `Eliminó la cuenta de ${bitacora.nombreDe(antes)}`, detalle: bitacora.diferencias('usuario', antes, null) }, transaction);
        await borrarImagen(models, user.imagen_perfil, transaction);
        // La ficha de cliente se va con la cuenta, salvo que tenga pedidos que conservar en el historial.
        if (ficha && !(await Order.count({ where: { cliente_id: ficha.cliente_id }, transaction }))) {
          await Cart.destroy({ where: { cliente_id: ficha.cliente_id }, transaction });
          await Wishlist.destroy({ where: { cliente_id: ficha.cliente_id }, transaction });
          await ficha.destroy({ transaction });
        }
      });
      res.json({ message: 'Usuario eliminado correctamente' });
    } catch (error) {
      if (error.name === 'SequelizeForeignKeyConstraintError') {
        return res.status(409).json({ message: 'No se puede eliminar: la cuenta tiene registros asociados. Desactívala en su lugar.' });
      }
      console.error('Error al eliminar usuario:', error);
      res.status(500).json({ message: 'Error al eliminar usuario' });
    }
  });

  router.post('/upload-photo/:id', subida.single('profilePhoto'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: 'No se subió ningún archivo.' });
      if (!tipoDe(req.file.buffer)) return res.status(400).json({ message: MENSAJE_FORMATO });
      const user = await User.findByPk(req.params.id);
      if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });
      const anterior = user.imagen_perfil;
      const imagen_perfil = await sequelize.transaction(async (transaction) => {
        const ruta = await guardarImagen(models, req.file.buffer, transaction);
        await user.update({ imagen_perfil: ruta }, { transaction });
        await borrarImagen(models, anterior, transaction);
        return ruta;
      });
      res.status(200).json({ message: 'Imagen subida exitosamente', imagen_perfil });
    } catch (error) {
      console.error('Error al subir la imagen:', error);
      res.status(500).json({ message: 'Error al subir la imagen' });
    }
  });

  // ---------- Recuperar contraseña ----------
  router.post('/Codigo/Verificar', limiteRecuperacion, async (req, res) => {
    const correo_electronico = normalizarCorreo(req.body.correo_electronico);
    try {
      const user = correo_electronico ? await User.findOne({ where: porCorreo(correo_electronico) }) : null;
      if (user) {
        const codigo = String(crypto.randomInt(100000, 1000000));
        await CodigoRecuperacion.upsert({ correo: correo_electronico, codigo_hash: cifrar(codigo), vence: new Date(Date.now() + VIGENCIA_CODIGO_MS), intentos: 0 });
        const base = process.env.APP_URL || `http://localhost:${config.PORT}`;
        const enlace = `${base}/recuperar-password?email=${encodeURIComponent(correo_electronico)}&code=${codigo}`;
        if (process.env.CORREO_EN_CONSOLA === 'si') {
          // Solo para pruebas locales: no se envía correo.
          console.log(`[RECUPERACIÓN] enlace: ${enlace}`);
        } else {
          await transporter.sendMail({
            from: config.EMAIL_USER,
            to: user.correo_electronico,
            subject: 'Código de recuperación de contraseña',
            html: `<p>Haz clic en el siguiente enlace para recuperar tu contraseña (vale 15 minutos):</p>
                   <p><a href="${enlace}">Cambiar mi contraseña</a></p>
                   <p>Tu código de recuperación es: <strong>${codigo}</strong></p>`,
          });
        }
      }
      // Misma respuesta exista o no el correo, para no revelar qué cuentas existen.
      res.status(200).json({ message: MENSAJE_RECUPERACION });
    } catch (error) {
      // No se devuelve 500: eso revelaría qué correos existen.
      console.error('Error al enviar el correo:', error.message);
      res.status(200).json({ message: MENSAJE_RECUPERACION });
    }
  });

  router.post('/verificar-codigo/code', async (req, res) => {
    try {
      const correo_electronico = normalizarCorreo(req.body.correo_electronico);
      const { code, newPassword } = req.body;
      const guardado = correo_electronico ? await CodigoRecuperacion.findByPk(correo_electronico) : null;
      if (!guardado || Date.now() > guardado.vence.getTime()) {
        if (guardado) await guardado.destroy();
        return res.status(400).json({ message: 'El código no es válido o ya venció. Pide uno nuevo.' });
      }
      // Un envío sin código no prueba nada: no gasta intentos ni borra el código guardado de la persona.
      if (typeof code !== 'string' || !code.trim()) return res.status(400).json({ message: 'Escribe el código que te enviamos' });
      if (guardado.intentos + 1 > INTENTOS_MAXIMOS) {
        await guardado.destroy();
        return res.status(429).json({ message: 'Demasiados intentos. Pide un código nuevo.' });
      }
      const intento = code.trim();
      const coincide = crypto.timingSafeEqual(Buffer.from(cifrar(intento)), Buffer.from(guardado.codigo_hash));
      if (!coincide) {
        await guardado.update({ intentos: guardado.intentos + 1 });
        return res.status(400).json({ message: 'Código incorrecto' });
      }
      if (!CLAVE_VALIDA(newPassword)) return res.status(400).json({ message: MENSAJE_CLAVE });

      const user = await User.findOne({ where: porCorreo(correo_electronico) });
      if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });
      await user.update({ contrasena: await bcrypt.hash(newPassword, 10) });
      await guardado.destroy();
      res.status(200).json({ message: 'Contraseña cambiada exitosamente' });
    } catch (error) {
      console.error('Error al cambiar la contraseña:', error);
      res.status(500).json({ message: 'Error al actualizar la contraseña' });
    }
  });

  return router;
};
