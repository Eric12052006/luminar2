// Servidor de Luminar: sistema de ventas e inventario.
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { entero } = require('./utils/valores');
const { porCorreo } = require('./utils/correo');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const { Sequelize } = require('sequelize');
const config = require('./config');
const crearAcceso = require('./middleware/acceso');

const app = express();
app.disable('x-powered-by');

// ---------- Base de datos ----------
const esSqlite = config.DB_DIALECT === 'sqlite';
const sequelize = new Sequelize(config.DB_NAME, config.DB_USER, config.DB_PASSWORD, {
  host: config.DB_HOST,
  port: config.DB_PORT,
  dialect: config.DB_DIALECT,
  storage: esSqlite ? 'revision-local.sqlite' : undefined,
  logging: false,
  pool: { max: 5, min: 0, acquire: 30000, idle: 10000 },
});
const models = require('./models/init-models')(sequelize);
models.sequelize = sequelize; // las rutas de órdenes lo usan para abrir transacciones
const acceso = crearAcceso(models);
const { CLIENTE, VENDEDOR, ADMIN } = acceso;

// Detrás de un proxy (Railway, Render, Netlify…) la IP real del visitante llega en X-Forwarded-For. Solo se confía en esa cabecera
// si se indica cuántos proxies hay (TRUST_PROXY=1): si no, cualquiera podría inventarla y saltarse los límites de peticiones.
const proxies = Number(process.env.TRUST_PROXY);
if (Number.isInteger(proxies) && proxies > 0) app.set('trust proxy', proxies);

// ---------- Middlewares generales ----------
// Política de contenido (CSP): solo se cargan recursos de esta web y de las bibliotecas que usan las pantallas.
// Los scripts dentro de cada página siguen permitidos ('unsafe-inline'); lo que se bloquea es que otra web
// incruste la tienda, que se envíen formularios a otros sitios y que se cargue código desde dominios no listados.
const CDN = ['https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com'];
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", ...CDN],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn-uicons.flaticon.com', ...CDN],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdn-uicons.flaticon.com', ...CDN],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Límites de peticiones a la API por IP (las páginas y los archivos no cuentan). Se cuentan en memoria y se reinician con el servidor.
const limite = (windowMs, max, mensaje, saltar) => rateLimit({
  windowMs, limit: max, standardHeaders: true, legacyHeaders: false, skip: saltar, message: { message: mensaje },
});
const escribe = (req) => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
// Por defecto 300 peticiones por minuto en total, 60 de ellas para guardar cambios (crear, editar o borrar).
// Se pueden cambiar con LIMITE_PETICIONES y LIMITE_ESCRITURAS en .env (por ejemplo, una tienda con muchos vendedores en la misma red).
const numero = (valor, porDefecto) => (Number.isInteger(Number(valor)) && Number(valor) > 0 ? Number(valor) : porDefecto);
app.use('/api', limite(60 * 1000, numero(process.env.LIMITE_PETICIONES, 300), 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.'));
app.use('/api', limite(60 * 1000, numero(process.env.LIMITE_ESCRITURAS, 60), 'Estás guardando cambios muy rápido. Espera un minuto e inténtalo de nuevo.', (req) => !escribe(req)));
// Crear cuentas: 20 por hora desde la misma IP.
app.post('/api/user', limite(60 * 60 * 1000, 20, 'Se crearon demasiadas cuentas desde esta conexión. Inténtalo más tarde.'));
app.use((req, res, next) => { req.models = models; next(); });
app.use(acceso.identificar);

// ---------- Permisos de la API ----------
const abierto = (req, res, next) => next();
const porMetodo = (paraLectura, paraEscritura) => (req, res, next) =>
  (['GET', 'HEAD'].includes(req.method) ? paraLectura : paraEscritura)(req, res, next);
const juntar = (...mws) => (req, res, next) => {
  let i = 0;
  const siguiente = (err) => (err || i >= mws.length ? next(err) : mws[i++](req, res, siguiente));
  siguiente();
};
// Los clientes no pueden pedir el listado completo de carritos, deseos, etc.
const listaSoloPersonal = (req, res, next) =>
  req.usuario && req.usuario.rol_id === CLIENTE && req.method === 'GET' && req.path === '/'
    ? res.status(403).json({ message: 'No tienes permiso para esta acción' })
    : next();

// Un cliente solo puede registrar su propio perfil, con el correo de su cuenta.
const perfilPropio = (req, res, next) => {
  if (req.usuario && req.usuario.rol_id === CLIENTE && req.body) req.body.correo_electronico = req.usuario.correo;
  next();
};
// Sin sesión de administrador, toda cuenta nueva o editada se queda como Cliente.
const sinRolPropio = (req, res, next) => {
  if (!req.usuario || req.usuario.rol_id !== ADMIN) { delete req.body.rol_id; delete req.body.permisos; }
  next();
};

// Un cliente solo puede registrar pagos y detalles en sus propias órdenes (el personal pasa siempre).
async function miOrdenPorCuerpo(req, res, next) {
  if (!req.usuario) return res.status(401).json({ message: 'Inicia sesión para continuar' });
  if (req.usuario.rol_id !== CLIENTE) return next();
  try {
    const cliente = await models.Client.findOne({ where: porCorreo(req.usuario.correo) });
    const ordenId = entero(req.body && req.body.orden_id);
    const orden = ordenId ? await models.Order.findByPk(ordenId) : null;
    return cliente && orden && orden.cliente_id === cliente.cliente_id
      ? next()
      : res.status(403).json({ message: 'No tienes permiso para esta orden' });
  } catch (error) { return next(error); }
}

const intentosDeIngreso = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.' },
});

// Quién puede leer cada lista: lo que muestran las pantallas de ventas, clientes y reportes.
const VER_VENTAS = ['ventas.ver', 'reportes.ver'];
const VER_CLIENTES = ['clientes.ver', 'ventas.ver', 'ventas.crear', 'reportes.ver'];

const permisos = {
  '/api/user': (req, res, next) => {
    const publica = req.method === 'POST' && ['/', '/login', '/Codigo/Verificar', '/verificar-codigo/code', '/verificar-correo', '/reenviar-verificacion', '/logout'].includes(req.path);
    if (publica) return req.path === '/' ? sinRolPropio(req, res, next) : next();
    if (req.method === 'GET' && req.path === '/') return acceso.administrador(req, res, next);
    if (req.method === 'DELETE') return acceso.administrador(req, res, next);
    return juntar(acceso.sesion, sinRolPropio)(req, res, next);
  },
  '/api/product': porMetodo(abierto, acceso.permiso('productos.editar')),
  '/api/category': porMetodo(abierto, acceso.permiso('productos.editar')),
  // Clientes: el personal necesita el permiso que corresponda; un cliente solo toca su propia ficha.
  '/api/client': (req, res, next) => {
    if (req.method === 'POST') return juntar(acceso.permisoOCliente('clientes.editar', 'ventas.crear'), perfilPropio)(req, res, next);
    if (req.method === 'DELETE') return acceso.permiso('clientes.editar')(req, res, next);
    if (req.method === 'GET' && req.path === '/') return acceso.permiso(...VER_CLIENTES)(req, res, next);
    if (req.method === 'GET') return acceso.permisoOCliente(...VER_CLIENTES)(req, res, next);
    return acceso.permisoOCliente('clientes.editar')(req, res, next);
  },
  '/api/cart': juntar(acceso.sesion, listaSoloPersonal, acceso.soloLoPropio),
  // Las reseñas se leen sin sesión; opinar, borrar y saber si puedo opinar requieren sesión.
  '/api/review': (req, res, next) => (req.method === 'GET' && !req.path.startsWith('/puede') ? next() : juntar(acceso.sesion, acceso.soloLoPropio)(req, res, next)),
  '/api/wishlist': juntar(acceso.sesion, listaSoloPersonal, acceso.soloLoPropio),
  '/api/order': (req, res, next) => {
    if (['PUT', 'DELETE'].includes(req.method)) return acceso.permiso('ventas.gestionar')(req, res, next);
    const permiso = req.method === 'POST' ? acceso.permisoOCliente('ventas.crear') : acceso.permisoOCliente(...VER_VENTAS);
    return juntar(permiso, acceso.soloLoPropio)(req, res, next);
  },
  '/api/orderDetail': (req, res, next) => {
    if (req.method === 'GET' && req.path.startsWith('/orden/')) return acceso.permisoOCliente(...VER_VENTAS)(req, res, next);
    return acceso.permiso(...VER_VENTAS)(req, res, next);
  },
  '/api/payment': (req, res, next) => {
    if (req.method === 'POST') return juntar(acceso.permisoOCliente('ventas.crear', 'ventas.gestionar'), miOrdenPorCuerpo)(req, res, next);
    if (req.method === 'GET') return acceso.permiso(...VER_VENTAS)(req, res, next);
    return acceso.permiso('ventas.gestionar')(req, res, next);
  },
  '/api/orderTracking': acceso.permiso('ventas.ver'),
};

app.post('/api/user/login', intentosDeIngreso);
app.post('/api/user/Codigo/Verificar', intentosDeIngreso);
app.post('/api/user/verificar-codigo/code', intentosDeIngreso);
app.post('/api/user/verificar-correo', intentosDeIngreso);

for (const [ruta, permiso] of Object.entries(permisos)) {
  const nombre = ruta.replace('/api/', '');
  const router = require(`./routes/${nombre}.routes`)(models);
  // Las comprobaciones de :id, :clienteId y :ordenId se registran en el propio router, donde Express ya conoce esos valores.
  for (const [parametro, comprobar] of Object.entries(acceso.parametros[nombre] || {})) router.param(parametro, comprobar);
  app.use(ruta, permiso, router);
}

// Productos relacionados (misma categoría) para la pantalla de detalle.
app.get('/api/relatedProducts/:categoriaId', async (req, res) => {
  try {
    const productos = await models.Product.findAll({
      where: { categoria_id: req.params.categoriaId, estado: 'activo' },
      limit: 8,
    });
    res.json(productos);
  } catch (error) {
    res.status(500).json({ message: 'Error al obtener productos relacionados', error: error.message });
  }
});

app.use('/api', (req, res) => res.status(404).json({ message: 'Ruta no encontrada' }));

// ---------- Pantallas ----------
const publicas = {
  '/': 'login-register.html',
  '/index': 'index.html',
  '/shopPortal': 'shopPortal.html',
  '/details': 'details.html',
  '/forget-password': 'forget-password.html',
  '/recuperar-password': 'recuperar-contraseña.html',
  '/verificar-correo': 'verificar-correo.html',
  '/privacy-policy': 'privacy-policy.html',
  '/politicas-de-uso': 'politicas-de-uso.html',
};
// Tienda: el personal (vendedor y administrador) también puede recorrerla como vista de cliente.
const tienda = {
  '/indexCliente': 'Cliente/indexCliente.html',
  '/shopCliente': 'Cliente/shopCliente.html',
  '/detailsCliente/:producto_id': 'Cliente/detailsCliente.html',
};
// Cuenta del cliente: solo para clientes.
const cliente = {
  '/cartCliente': 'Cliente/cartCliente.html',
  '/whishlistCliente': 'Cliente/wishlistCliente.html',
  '/ordersCliente': 'Cliente/ordersCliente.html',
  '/editarperfilCliente': 'Cliente/editarperfilCliente.html',
};
// Panel único: cada pantalla pide el permiso que corresponde; Usuarios es solo del administrador.
const panel = {
  '/panel': 'Panel/inicio.html',
  '/panel/perfil': 'Panel/perfil.html',
};
const panelConPermiso = {
  '/panel/nueva-venta': ['Panel/nueva-venta.html', 'ventas.crear'],
  '/panel/ventas': ['Panel/ventas.html', 'ventas.ver'],
  '/panel/productos': ['Panel/productos.html', 'productos.ver'],
  '/panel/clientes': ['Panel/clientes.html', 'clientes.ver'],
  '/panel/reportes': ['Panel/reportes.html', 'reportes.ver'],
};
const panelAdmin = {
  '/panel/usuarios': 'Panel/usuarios.html',
};
const publicarPantallas = (rutas, guardia) => {
  for (const [ruta, archivo] of Object.entries(rutas)) {
    const manejador = (req, res) => res.sendFile(path.join(__dirname, 'views', archivo));
    guardia ? app.get(ruta, guardia, manejador) : app.get(ruta, manejador);
  }
};
publicarPantallas(publicas);
publicarPantallas(tienda, acceso.pantalla(CLIENTE, VENDEDOR, ADMIN));
publicarPantallas(cliente, acceso.pantalla(CLIENTE));
publicarPantallas(panel, acceso.pantalla(VENDEDOR, ADMIN));
publicarPantallas(panelAdmin, acceso.pantalla(ADMIN));
for (const [ruta, [archivo, clave]] of Object.entries(panelConPermiso)) {
  app.get(ruta, acceso.pantallaCon(clave), (req, res) => res.sendFile(path.join(__dirname, 'views', archivo)));
}

app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));

// Cualquier error inesperado responde con JSON; el detalle técnico solo se muestra en desarrollo.
app.use((err, req, res, next) => {
  const status = err.status || (err.name === 'MulterError' ? 400 : 500);
  if (status >= 500) console.error(err.stack);
  // Un cuerpo JSON mal formado no revela detalles del analizador.
  const mensajeSubida = err.code === 'LIMIT_FILE_SIZE' ? 'La imagen pesa más de 3 MB'
    : err.type === 'entity.parse.failed' ? 'Los datos enviados no tienen un formato válido'
    : err.message;
  res.status(status).json({
    message: status < 500 || config.NODE_ENV === 'development' ? mensajeSubida : 'Ocurrió un error en el servidor',
  });
});

// ---------- Arranque ----------
async function iniciar() {
  try {
    await sequelize.authenticate();
    // Solo crea las tablas que faltan. Modificar tablas existentes es opcional (DB_SYNC_ALTER=si) porque
    // puede borrar datos; para cambios de estructura en producción conviene usar migraciones.
    await sequelize.sync(process.env.DB_SYNC_ALTER === 'si' ? { alter: true } : {});
    // Bases creadas antes de guardar la talla y el color de cada prenda del pedido: se agregan esas dos columnas.
    const consultas = sequelize.getQueryInterface();
    const columnasDetalle = await consultas.describeTable('Order_Details');
    for (const columna of ['talla', 'color']) {
      if (!columnasDetalle[columna]) await consultas.addColumn('Order_Details', columna, { type: require('sequelize').DataTypes.STRING(50), allowNull: true });
    }
    // Bases creadas antes de los permisos por usuario: se agrega la columna con la lista de permisos.
    const columnasUsuario = await consultas.describeTable('Usuarios');
    if (!columnasUsuario.permisos) await consultas.addColumn('Usuarios', 'permisos', { type: require('sequelize').DataTypes.TEXT, allowNull: true });
    // Bases creadas antes de confirmar el correo: se agregan las columnas; las cuentas que ya existían quedan confirmadas.
    if (!columnasUsuario.correo_verificado) await consultas.addColumn('Usuarios', 'correo_verificado', { type: require('sequelize').DataTypes.BOOLEAN, allowNull: false, defaultValue: true });
    if (!columnasUsuario.verificacion_hash) await consultas.addColumn('Usuarios', 'verificacion_hash', { type: require('sequelize').DataTypes.STRING(64), allowNull: true });
    if (!columnasUsuario.verificacion_vence) await consultas.addColumn('Usuarios', 'verificacion_vence', { type: require('sequelize').DataTypes.DATE, allowNull: true });
    // Bases creadas antes del vencimiento de pedidos: se agrega la columna con la fecha límite de pago.
    const columnasOrden = await consultas.describeTable('Ordenes');
    if (!columnasOrden.vence_en) await consultas.addColumn('Ordenes', 'vence_en', { type: require('sequelize').DataTypes.DATE, allowNull: true });
    // Bases creadas antes de la clave de un solo uso de los pedidos: se agrega la columna y su índice único.
    if (!columnasOrden.clave_unica) await consultas.addColumn('Ordenes', 'clave_unica', { type: require('sequelize').DataTypes.STRING(64), allowNull: true });
    const indicesOrden = await consultas.showIndex('Ordenes');
    if (!indicesOrden.some((i) => i.name === 'ordenes_clave_unica')) await consultas.addIndex('Ordenes', ['clave_unica'], { unique: true, name: 'ordenes_clave_unica' });
    // Bases creadas antes del stock por talla: cada prenda recibe sus variantes (su stock se reparte entre las tallas de su lista).
    const repartidas = await require('./utils/variantes').rellenar(models);
    if (repartidas) console.log(`Stock por talla: ${repartidas} prendas pasaron a tener variantes (revisa el reparto en Productos).`);
    // La lista de tallas de una prenda ahora admite hasta 40 caracteres (antes 10); en MySQL hay que ensancharla.
    if (['mysql', 'mariadb'].includes(sequelize.getDialect())) {
      try { await consultas.changeColumn('Productos', 'talla', { type: require('sequelize').DataTypes.STRING(40), allowNull: true }); }
      catch (error) { console.error('No se pudo ensanchar Productos.talla:', error.message); }
    }
    // Niveles de acceso que usa la aplicación (1 solo tienda, 2 panel con permisos, 3 administrador); sin ellos no se puede crear ningún usuario.
    for (const [rol_id, nombre_rol] of [[CLIENTE, 'Cliente'], [VENDEDOR, 'Vendedor'], [ADMIN, 'Administrador']]) {
      await models.Role.findOrCreate({ where: { rol_id }, defaults: { rol_id, nombre_rol } });
    }
    const cerradasGuardadas = await require('./middleware/acceso').cargarCerradas(models);
    if (cerradasGuardadas) console.log(`Sesiones cerradas que siguen sin valer: ${cerradasGuardadas}`);
    await models.CodigoRecuperacion.destroy({ where: { vence: { [require('sequelize').Op.lt]: new Date() } } }); // códigos que ya vencieron
    require('./utils/vencimiento').vigilarPedidos(models);
    app.listen(config.PORT, () => console.log(`Luminar listo en http://localhost:${config.PORT} (${config.NODE_ENV})`));
  } catch (error) {
    console.error('No se pudo iniciar el servidor:', error.message);
    process.exit(1);
  }
}

// Un error suelto en una petición se registra, pero no apaga el servidor para todos.
process.on('unhandledRejection', (motivo) => console.error('Error sin controlar:', motivo));

if (require.main === module) iniciar();

module.exports = app;
