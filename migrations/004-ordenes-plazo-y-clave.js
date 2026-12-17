// Bases creadas antes del vencimiento de pedidos y de su clave de un solo uso.
// El índice único de la clave no se declara en el modelo: así una base vieja no lo pide antes de tener la columna.
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  await ctx.agregarColumna('Ordenes', 'vence_en', { type: DataTypes.DATE, allowNull: true });
  await ctx.agregarColumna('Ordenes', 'clave_unica', { type: DataTypes.STRING(64), allowNull: true });
  await ctx.agregarIndice('Ordenes', ['clave_unica'], { unique: true, name: 'ordenes_clave_unica' });
};
