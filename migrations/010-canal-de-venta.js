// Canal de venta de cada pedido (web, tienda, WhatsApp…). Los pedidos anteriores quedan sin canal: no se sabe por dónde
// entraron y no se inventa. Los reportes los cuentan aparte, como "Sin canal".
const { DataTypes } = require('sequelize');

exports.up = async (ctx) => {
  await ctx.agregarColumna('Ordenes', 'canal', { type: DataTypes.STRING(20), allowNull: true });
};
