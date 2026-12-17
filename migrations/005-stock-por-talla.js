// Stock por talla: tabla de variantes y reparto del stock que ya tenía cada prenda entre las tallas de su lista.
const { DataTypes } = require('sequelize');
const { rellenar } = require('../utils/variantes');

exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.Variante);
  // La lista de tallas de una prenda admite 40 caracteres (antes 10); en MySQL hay que ensancharla a mano.
  if (['mysql', 'mariadb'].includes(ctx.dialecto)) {
    const columnas = await ctx.columnas('Productos');
    if (!/\((\d+)\)/.test(columnas.talla.type) || Number(/\((\d+)\)/.exec(columnas.talla.type)[1]) < 40) {
      try {
        await ctx.consultas.changeColumn('Productos', 'talla', { type: DataTypes.STRING(40), allowNull: true });
      } catch (error) {
        throw new Error(`no se pudo ensanchar Productos.talla (${error.message}). Ejecuta en la base: ALTER TABLE Productos MODIFY talla VARCHAR(40) NULL; y reinicia el servidor`);
      }
    }
  }
  const repartidas = await rellenar(ctx.models);
  if (repartidas) console.log(`Stock por talla: ${repartidas} prendas pasaron a tener variantes (revisa el reparto en Productos).`);
};
