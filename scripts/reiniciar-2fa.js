// node scripts/reiniciar-2fa.js correo@ejemplo.com
// Quita la verificación en dos pasos de una cuenta del personal. Sirve cuando alguien (por ejemplo el único administrador)
// perdió el celular y también los códigos de respaldo y ya no hay otro administrador que pueda quitársela desde el panel.
// Después esa persona entra con su contraseña y puede activarla otra vez desde «Mi perfil». Queda anotado en Actividad.
require('dotenv').config();
const { crearConexion } = require('../utils/conexion');
const { prepararBase } = require('../utils/migraciones');
const { normalizarCorreo, correoValido, porCorreo } = require('../utils/correo');
const bitacora = require('../utils/bitacora');

(async () => {
  const correo = normalizarCorreo(process.argv[2]);
  if (!correoValido(correo)) throw new Error('Uso: node scripts/reiniciar-2fa.js correo@ejemplo.com');
  const { sequelize, models } = crearConexion();
  try {
    await prepararBase({ sequelize, models, log: () => {} });
    const user = await models.User.findOne({ where: porCorreo(correo) });
    if (!user) throw new Error(`No hay ninguna cuenta con el correo ${correo}`);
    if (!user.totp_activo && !user.totp_secreto) {
      console.log(`La cuenta ${user.correo_electronico} no tiene verificación en dos pasos. No se cambió nada.`);
      return;
    }
    await sequelize.transaction(async (transaction) => {
      await user.update({ totp_activo: false, totp_secreto: null, totp_ultimo_paso: null, totp_fallos: 0, totp_bloqueo: null }, { transaction });
      await models.CodigoRespaldo.destroy({ where: { usuario_id: user.usuario_id }, transaction });
      // Sin sesión de por medio: en Actividad aparece como hecho por «Sistema».
      await bitacora.anotar(models, null, {
        accion: 'usuario.2fa_reiniciar',
        entidad_id: user.usuario_id,
        resumen: `Quitó la verificación en dos pasos de ${bitacora.nombreDe(user)} (desde el servidor)`,
      }, transaction);
    });
    console.log(`Verificación en dos pasos quitada de ${user.correo_electronico}. Ya puede entrar solo con su contraseña.`);
  } finally {
    await sequelize.close();
  }
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
