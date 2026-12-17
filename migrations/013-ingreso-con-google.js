// Ingreso con Google (solo clientes): cada cuenta guarda el identificador fijo que le da Google (`sub`).
// El índice único no se declara en el modelo (igual que en la 004): así una base vieja no lo pide antes de tener la columna.
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  await ctx.agregarColumna('Usuarios', 'google_sub', { type: DataTypes.STRING(255), allowNull: true });
  await ctx.agregarIndice('Usuarios', ['google_sub'], { unique: true, name: 'usuarios_google_sub' });
};
