// Configuración de la aplicación. Todo valor sensible debe venir del archivo .env o del servidor;
// aquí no se guardan contraseñas ni claves.
require('dotenv').config();

const NODE_ENV = process.env.NODE_ENV || 'development';

// Sin JWT_SECRET propio, en producción el servidor no arranca; en desarrollo se usa una clave
// temporal distinta en cada arranque (las sesiones se cierran al reiniciar).
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  if (NODE_ENV === 'production') {
    throw new Error('Falta JWT_SECRET en el entorno (mínimo 32 caracteres).');
  }
  JWT_SECRET = require('crypto').randomBytes(32).toString('hex');
}

// Claves públicas con las que Google firma las credenciales del ingreso con Google. En producción siempre las de Google;
// fuera de producción se pueden cambiar (las pruebas automáticas usan un "Google" de mentira en un puerto local).
const URL_CLAVES_GOOGLE = 'https://www.googleapis.com/oauth2/v3/certs';

module.exports = {
  NODE_ENV,
  PORT: process.env.PORT || 5000,
  JWT_SECRET,
  DB_DIALECT: process.env.DB_DIALECT || 'mysql',
  DB_HOST: process.env.DB_HOST || '127.0.0.1',
  DB_PORT: process.env.DB_PORT || 3306,
  DB_USER: process.env.DB_USER || '',
  DB_PASSWORD: process.env.DB_PASSWORD || '',
  DB_NAME: process.env.DB_NAME || 'luminar',
  // Archivo de la base cuando DB_DIALECT=sqlite (solo para probar en local).
  DB_STORAGE: process.env.DB_STORAGE || 'revision-local.sqlite',
  EMAIL_USER: process.env.EMAIL_USER || '',
  EMAIL_PASS: process.env.EMAIL_PASS || '',
  // Quien se registra solo debe confirmar su correo antes de ingresar. Por defecto se exige en producción;
  // en local se puede activar con VERIFICAR_CORREO=si.
  VERIFICAR_CORREO: process.env.VERIFICAR_CORREO ? process.env.VERIFICAR_CORREO === 'si' : NODE_ENV === 'production',
  // Correo de la tienda: recibe el aviso de cada pedido nuevo hecho por un cliente (opcional).
  CORREO_TIENDA: process.env.CORREO_TIENDA || '',
  // Ingreso con Google, solo para clientes. Se activa al poner aquí el ID de cliente de Google; sin él no aparece el botón.
  GOOGLE_CLIENT_ID: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  GOOGLE_JWKS_URL: NODE_ENV === 'production' ? URL_CLAVES_GOOGLE : (process.env.GOOGLE_JWKS_URL || URL_CLAVES_GOOGLE),
  // Fecha de la última actualización de las políticas de uso y de privacidad (la que muestran las dos páginas).
  // Se guarda con cada aceptación. Si cambias el texto de las políticas, cambia esta fecha y la de las páginas.
  VERSION_POLITICAS: '2026-12-15',
};
