// Direcciones de envío guardadas por cada cliente (hasta 10, una principal). Es una tabla nueva: no toca nada de lo que ya había.
exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.Direccion);
};
