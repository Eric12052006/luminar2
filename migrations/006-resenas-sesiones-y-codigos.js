// Tablas de reseñas, de sesiones cerradas y de códigos de recuperación (antes no existían o vivían en memoria).
exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.Review);
  await ctx.crearTabla(ctx.models.SesionCerrada);
  await ctx.crearTabla(ctx.models.CodigoRecuperacion);
};
