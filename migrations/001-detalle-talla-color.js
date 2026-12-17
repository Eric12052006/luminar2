// Bases creadas antes de guardar la talla y el color de cada prenda del pedido.
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  for (const columna of ['talla', 'color']) {
    await ctx.agregarColumna('Order_Details', columna, { type: DataTypes.STRING(50), allowNull: true });
  }
};
