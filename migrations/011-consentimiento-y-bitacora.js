// Consentimiento de datos y bitácora de cambios. Son tablas nuevas y quedan vacías: no se inventan aceptaciones de
// quienes ya estaban antes ni cambios que nadie anotó. Esas cuentas y clientes aparecen "sin registro".
exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.Consentimiento);
  await ctx.crearTabla(ctx.models.Bitacora);
};
