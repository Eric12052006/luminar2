// La cuenta del administrador: se crea (o se restablece) a partir de ADMIN_EMAIL y ADMIN_PASSWORD.
const bcrypt = require('bcryptjs');
const { normalizarCorreo, correoValido, porCorreo } = require('./correo');

const CLAVE_VALIDA = (c) => typeof c === 'string' && c.length >= 8 && c.length <= 128 && /[A-Za-z]/.test(c) && /\d/.test(c);

// Devuelve { usuario, creada }. Si la cuenta ya existe, restablece su contraseña, la deja activa y con nivel de administrador.
async function asegurarAdmin(models, { correo, clave, nombre = 'Administrador', apellido = 'Luminar' }) {
  const email = normalizarCorreo(correo);
  if (!correoValido(email)) throw new Error('ADMIN_EMAIL no es un correo válido');
  if (!CLAVE_VALIDA(clave)) throw new Error('ADMIN_PASSWORD debe tener de 8 a 128 caracteres, con letras y números');
  const contrasena = await bcrypt.hash(clave, 10);
  const { User, Role } = models;
  for (const [rol_id, nombre_rol] of [[1, 'Cliente'], [2, 'Vendedor'], [3, 'Administrador']]) {
    await Role.findOrCreate({ where: { rol_id }, defaults: { rol_id, nombre_rol } });
  }
  const existente = await User.findOne({ where: porCorreo(email) });
  if (existente) {
    await existente.update({ contrasena, rol_id: 3, estado: 'activo', correo_verificado: true });
    return { usuario: existente, creada: false };
  }
  const usuario = await User.create({ nombre, apellido, correo_electronico: email, contrasena, rol_id: 3, estado: 'activo', fecha_registro: new Date() });
  return { usuario, creada: true };
}

module.exports = { asegurarAdmin };
