// node scripts/crear-admin.js
// Crea la cuenta del administrador con ADMIN_EMAIL y ADMIN_PASSWORD (del .env o del entorno del servidor).
// Si la cuenta ya existe, le restablece la contraseña: sirve también si se pierde el acceso. Prepara la base si hace falta.
// Úsalo una vez en una tienda nueva; después puedes quitar ADMIN_PASSWORD del entorno.
require('dotenv').config();
const { crearConexion } = require('../utils/conexion');
const { prepararBase } = require('../utils/migraciones');
const { asegurarAdmin } = require('../utils/admin');

(async () => {
  const { sequelize, models } = crearConexion();
  try {
    await prepararBase({ sequelize, models, log: () => {} });
    const { usuario, creada } = await asegurarAdmin(models, {
      correo: process.env.ADMIN_EMAIL,
      clave: process.env.ADMIN_PASSWORD,
      nombre: process.env.ADMIN_NOMBRE || undefined,
      apellido: process.env.ADMIN_APELLIDO || undefined,
    });
    console.log(`Administrador ${creada ? 'creado' : 'actualizado'}: ${usuario.correo_electronico}`);
    if (usuario.totp_activo) console.log('Esa cuenta tiene la verificación en dos pasos activada: si perdiste el celular, quítala con node scripts/reiniciar-2fa.js ' + usuario.correo_electronico);
  } finally {
    await sequelize.close();
  }
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
