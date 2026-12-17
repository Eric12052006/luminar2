// Historial de cada pedido. La tabla Seguimiento_Ordenes que traía la versión original nunca se llenó desde ninguna
// pantalla. Se deja como está (por si alguien guardó datos a mano) y la aplicación simplemente ya no la usa.
exports.up = async (ctx) => {
  await ctx.crearTabla(ctx.models.HistorialPedido);
};
