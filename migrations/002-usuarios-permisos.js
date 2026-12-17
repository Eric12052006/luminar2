// Bases creadas antes de los permisos por usuario: se agrega la columna con la lista de permisos.
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  await ctx.agregarColumna('Usuarios', 'permisos', { type: DataTypes.TEXT, allowNull: true });
};
