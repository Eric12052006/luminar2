// Bases creadas antes de confirmar el correo: se agregan las columnas. Las cuentas que ya existían quedan confirmadas.
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  await ctx.agregarColumna('Usuarios', 'correo_verificado', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true });
  await ctx.agregarColumna('Usuarios', 'verificacion_hash', { type: DataTypes.STRING(64), allowNull: true });
  await ctx.agregarColumna('Usuarios', 'verificacion_vence', { type: DataTypes.DATE, allowNull: true });
};
