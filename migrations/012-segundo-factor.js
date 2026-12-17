// Verificación en dos pasos del personal. Todas las cuentas que ya existían quedan sin ella (es opcional y cada persona la activa).
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  await ctx.agregarColumna('Usuarios', 'totp_secreto', { type: DataTypes.TEXT, allowNull: true });
  await ctx.agregarColumna('Usuarios', 'totp_activo', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
  await ctx.agregarColumna('Usuarios', 'totp_ultimo_paso', { type: DataTypes.INTEGER, allowNull: true });
  await ctx.agregarColumna('Usuarios', 'totp_fallos', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 });
  await ctx.agregarColumna('Usuarios', 'totp_bloqueo', { type: DataTypes.DATE, allowNull: true });
  await ctx.crearTabla(ctx.models.CodigoRespaldo);
};
