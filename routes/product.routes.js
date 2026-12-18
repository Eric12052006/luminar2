// Productos: la consulta es pública; crear, editar y borrar es solo del personal (lo controla server.js).
const { entero } = require('../utils/valores');
const express = require('express');
const { Op, where, fn, col } = require('sequelize');
const subida = require('../middleware/subida');
const { MAX_TALLAS, opciones, leerTallas, repartir, guardarTallas } = require('../utils/variantes');
const { listaDeColores, errorColorRepetido, planificar, aplicar, sincronizarPrincipal, borrarFotos } = require('../utils/fotos');
const { actorDe } = require('../utils/historial');
const { anotar, diferencias } = require('../utils/bitacora');
const { registrarMovimiento } = require('../utils/inventario');

// Solo estos campos se pueden escribir desde el formulario.
const ESTADOS = ['activo', 'inactivo', 'agotado'];
const texto = (valor) => (typeof valor === 'string' ? valor.trim() : '');

// Revisa lo que llega del formulario. Devuelve los datos limpios o un mensaje que explica qué corregir.
// Al crear, el nombre, la categoría, el precio y el stock son obligatorios; al editar solo se revisa lo que llega.
function revisarFormulario(cuerpo, creando) {
  const datos = {};
  const hay = (campo) => cuerpo[campo] !== undefined;
  if (creando || hay('nombre_producto')) {
    const nombre = texto(cuerpo.nombre_producto);
    if (!nombre) return { error: 'Escribe el nombre de la prenda' };
    if (nombre.length > 100) return { error: 'El nombre admite hasta 100 caracteres' };
    datos.nombre_producto = nombre;
  }
  if (creando || hay('precio')) {
    const precio = typeof cuerpo.precio === 'string' && !cuerpo.precio.trim() ? NaN : entero(cuerpo.precio);
    if (!Number.isFinite(precio) || precio < 0 || precio > 99999999) return { error: 'El precio debe ser un número de 0 en adelante' };
    datos.precio = precio;
  }
  if (hay('stock_tallas')) {
    // El stock por talla manda: de ahí salen el total y la lista de tallas de la prenda.
    const { mapa, error } = leerTallas(cuerpo.stock_tallas);
    if (error) return { error };
    datos.stock_tallas = mapa;
    datos.cantidad_stock = Object.values(mapa).reduce((suma, n) => suma + n, 0);
  } else if (creando || hay('cantidad_stock')) {
    const stock = typeof cuerpo.cantidad_stock === 'string' && !cuerpo.cantidad_stock.trim() ? NaN : entero(cuerpo.cantidad_stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) return { error: 'El stock debe ser un número entero de 0 en adelante' };
    datos.cantidad_stock = stock;
  }
  if (creando || hay('categoria_id')) {
    const categoria = entero(cuerpo.categoria_id);
    if (!Number.isInteger(categoria) || categoria < 1) return { error: 'Elige la categoría de la prenda' };
    datos.categoria_id = categoria;
  }
  if (hay('estado')) {
    if (!ESTADOS.includes(cuerpo.estado)) return { error: 'El estado de la prenda no es válido' };
    datos.estado = cuerpo.estado;
  }
  const limites = { talla: MAX_TALLAS, color: 50, especificaciones: 100, descripcion: 2000 };
  for (const [campo, largo] of Object.entries(limites)) {
    if (!hay(campo)) continue;
    const valor = texto(cuerpo[campo]);
    if (valor.length > largo) {
      return { error: campo === 'talla' ? `Las tallas admiten hasta ${MAX_TALLAS} caracteres en total (por ejemplo S,M,L)` : `El campo ${campo} admite hasta ${largo} caracteres` };
    }
    datos[campo] = valor || null;
  }
  if (datos.stock_tallas) delete datos.talla;
  return { datos };
}
// El estado sigue al stock: sin unidades queda agotada y con unidades vuelve a estar activa.
function ajustarEstado(datos, actual) {
  const stock = datos.cantidad_stock !== undefined ? datos.cantidad_stock : actual && actual.cantidad_stock;
  const estado = datos.estado !== undefined ? datos.estado : (actual ? actual.estado : 'activo');
  if (stock === 0 && estado === 'activo') datos.estado = 'agotado';
  else if (stock > 0 && estado === 'agotado') datos.estado = 'activo';
}

module.exports = (models) => {
  const router = express.Router();
  const { Product, Category, OrderDetail, Cart, Wishlist, Review, Variante, FotoProducto, sequelize } = models;
  const nombreRepetido = async (nombre, exceptoId) => {
    const condiciones = [where(fn('lower', col('nombre_producto')), nombre.toLowerCase())];
    if (exceptoId) condiciones.push({ producto_id: { [Op.ne]: exceptoId } });
    return !!(await Product.findOne({ where: { [Op.and]: condiciones } }));
  };
  const conCategoria = { model: Category, as: 'Categoria', attributes: ['nombre_categoria'] };
  // Cada prenda trae sus tallas con las unidades de cada una.
  const conTallas = { model: Variante, as: 'Variantes', attributes: ['talla', 'stock'] };
  const ordenTallas = [[{ model: Variante, as: 'Variantes' }, 'variante_id', 'ASC']];
  // ...y sus fotos, cada una con su color, la principal primero.
  const conFotos = { model: FotoProducto, as: 'Fotos', attributes: ['foto_id', 'ruta', 'color', 'orden'] };
  const ordenFotos = [[{ model: FotoProducto, as: 'Fotos' }, 'orden', 'ASC'], [{ model: FotoProducto, as: 'Fotos' }, 'foto_id', 'ASC']];
  const leer = (id) => Product.findByPk(id, { include: [conCategoria, conTallas, conFotos], order: [...ordenTallas, ...ordenFotos] });
  // Los archivos del formulario: la foto principal ("imagenes") y las demás ("fotos").
  const archivosDe = (req) => ({
    principal: req.files && req.files.imagenes && req.files.imagenes[0] ? req.files.imagenes[0].buffer : undefined,
    fotos: ((req.files && req.files.fotos) || []).map((f) => f.buffer),
  });
  const subidas = subida.fields([{ name: 'imagenes', maxCount: 1 }, { name: 'fotos', maxCount: 8 }]);

  router.get('/', async (req, res) => {
    try {
      res.json(await Product.findAll({ include: [conCategoria, conTallas, conFotos], order: [...ordenTallas, ...ordenFotos] }));
    } catch (error) {
      res.status(500).json({ message: 'Error al obtener productos', error: error.message });
    }
  });

  router.get('/:id', async (req, res) => {
    try {
      const producto = await leer(req.params.id);
      if (!producto) return res.status(404).json({ message: 'Producto no encontrado' });
      res.json(producto);
    } catch (error) {
      res.status(500).json({ message: 'Error al obtener producto', error: error.message });
    }
  });

  router.post('/', subidas, async (req, res) => {
    try {
      const { datos, error } = revisarFormulario(req.body, true);
      if (error) { return res.status(400).json({ message: error }); }
      if (!(await Category.findByPk(datos.categoria_id))) { return res.status(400).json({ message: 'La categoría elegida no existe' }); }
      if (await nombreRepetido(datos.nombre_producto)) { return res.status(409).json({ message: 'Ya existe una prenda con ese nombre' }); }
      // Sin stock por talla, el total se reparte entre las tallas de la lista (o queda en una sola, "talla única").
      const { stock_tallas, ...campos } = datos;
      const mapa = stock_tallas || repartir(datos.cantidad_stock, opciones(datos.talla));
      ajustarEstado(campos, null);
      const colorRepetido = errorColorRepetido(listaDeColores(datos.color));
      if (colorRepetido) return res.status(400).json({ message: colorRepetido });
      const { plan, error: errorFotos } = planificar({ cuerpo: req.body, archivos: archivosDe(req), existentes: [], colores: listaDeColores(datos.color) });
      if (errorFotos) return res.status(400).json({ message: errorFotos });
      const producto = await sequelize.transaction(async (transaction) => {
        const nuevo = await Product.create({ ...campos, imagenes: null, fecha_creacion: new Date() }, { transaction });
        const principal = await aplicar(models, nuevo, plan, transaction);
        if (principal) await nuevo.update({ imagenes: principal }, { transaction });
        await guardarTallas(models, nuevo, mapa, transaction, { actor: actorDe(req), tipo: 'inicial', motivo: 'Stock inicial' });
        await anotar(models, req, { accion: 'producto.crear', entidad_id: nuevo.producto_id, resumen: `Creó la prenda ${nuevo.nombre_producto}`, detalle: diferencias('producto', null, nuevo.toJSON()) }, transaction);
        return nuevo;
      });
      res.status(201).json(await leer(producto.producto_id));
    } catch (error) {
      console.error('Error al crear producto:', error);
      res.status(500).json({ message: 'No se pudo crear la prenda' });
    }
  });

  router.put('/:id', subidas, async (req, res) => {
    try {
      const producto = await Product.findByPk(req.params.id);
      if (!producto) { return res.status(404).json({ message: 'Producto no encontrado' }); }
      const { datos, error } = revisarFormulario(req.body, false);
      if (error) { return res.status(400).json({ message: error }); }
      // Por qué cambia el stock (entrada de mercancía, conteo físico, daño…); queda en los movimientos de inventario.
      const motivoStock = typeof req.body.motivo_stock === 'string' ? req.body.motivo_stock.trim() : '';
      if (motivoStock.length > 100) return res.status(400).json({ message: 'El motivo del ajuste admite hasta 100 caracteres' });
      if (datos.categoria_id !== undefined && !(await Category.findByPk(datos.categoria_id))) {
        return res.status(400).json({ message: 'La categoría elegida no existe' });
      }
      if (datos.nombre_producto && (await nombreRepetido(datos.nombre_producto, producto.producto_id))) {
        return res.status(409).json({ message: 'Ya existe una prenda con ese nombre' });
      }
      // Cambiar el total o las tallas por separado solo se entiende en una prenda de una sola talla.
      const { stock_tallas, ...campos } = datos;
      let mapa = stock_tallas;
      if (!mapa && (campos.cantidad_stock !== undefined || campos.talla !== undefined)) {
        const variantes = await Variante.findAll({ where: { producto_id: producto.producto_id }, order: [['variante_id', 'ASC']] });
        const tallasActuales = variantes.map((v) => v.talla).filter(Boolean).join(',');
        if (campos.talla !== undefined && (campos.talla || '') !== tallasActuales) {
          return res.status(400).json({ message: 'Para cambiar las tallas indica también las unidades de cada una' });
        }
        if (campos.cantidad_stock !== undefined && campos.cantidad_stock !== producto.cantidad_stock) {
          if (variantes.length > 1) {
            return res.status(400).json({ message: 'Esta prenda tiene stock por talla: indica las unidades de cada talla' });
          }
          mapa = { [variantes.length ? variantes[0].talla : '']: campos.cantidad_stock };
        }
      }
      ajustarEstado(campos, producto);
      // Las fotos: las nuevas se suman, y se pueden quitar, recolorear o elegir otra principal. Sin cambios, se conservan.
      await sincronizarPrincipal(models, producto);
      const existentes = await FotoProducto.findAll({ where: { producto_id: producto.producto_id }, order: [['orden', 'ASC'], ['foto_id', 'ASC']] });
      const colores = listaDeColores(datos.color !== undefined ? datos.color : producto.color);
      // La lista solo se revisa si se está cambiando: una prenda con colores repetidos de antes se sigue editando.
      const colorRepetido = datos.color !== undefined && errorColorRepetido(colores);
      if (colorRepetido) return res.status(400).json({ message: colorRepetido });
      const { plan, error: errorFotos } = planificar({ cuerpo: req.body, archivos: archivosDe(req), existentes, colores });
      if (errorFotos) return res.status(400).json({ message: errorFotos });
      const antes = producto.toJSON();
      await sequelize.transaction(async (transaction) => {
        const imagenes = await aplicar(models, producto, plan, transaction);
        await producto.update({ ...campos, imagenes, fecha_modificacion: new Date() }, { transaction });
        if (mapa) await guardarTallas(models, producto, mapa, transaction, { actor: actorDe(req), tipo: 'ajuste', motivo: motivoStock || 'Ajuste manual' });
        // Se compara con lo que quedó guardado (el total de unidades sale de las tallas).
        const despues = await Product.findByPk(producto.producto_id, { transaction });
        const detalle = diferencias('producto', antes, despues.toJSON());
        if (detalle || plan.cambio) {
          const resumen = plan.cambio ? `Editó la prenda ${despues.nombre_producto} (con cambios en las fotos)` : `Editó la prenda ${despues.nombre_producto}`;
          await anotar(models, req, { accion: 'producto.editar', entidad_id: producto.producto_id, resumen, detalle }, transaction);
        }
      });
      res.json(await leer(producto.producto_id));
    } catch (error) {
      console.error('Error al actualizar producto:', error);
      res.status(500).json({ message: 'No se pudo actualizar la prenda' });
    }
  });

  router.delete('/:id', async (req, res) => {
    try {
      const producto = await Product.findByPk(req.params.id);
      if (!producto) return res.status(404).json({ message: 'Producto no encontrado' });
      // Una prenda que ya se vendió se conserva para el historial: se oculta poniéndola inactiva.
      const vendidas = await OrderDetail.count({ where: { producto_id: producto.producto_id } });
      if (vendidas) {
        return res.status(409).json({ message: 'No se puede eliminar: ya tiene pedidos. Ponla en estado inactivo para ocultarla de la tienda.' });
      }
      const antes = producto.toJSON();
      await sequelize.transaction(async (transaction) => {
        const donde = { where: { producto_id: producto.producto_id }, transaction };
        for (const v of await Variante.findAll(donde)) {
          await registrarMovimiento(models, { producto, talla: v.talla, cantidad: -v.stock, stock: 0, tipo: 'baja', motivo: 'Prenda eliminada' }, actorDe(req), transaction);
        }
        await Variante.destroy(donde);
        await Cart.destroy(donde);
        await Wishlist.destroy(donde);
        if (Review) await Review.destroy(donde);
        await borrarFotos(models, producto, transaction);
        await producto.destroy({ transaction });
        await anotar(models, req, { accion: 'producto.eliminar', entidad_id: antes.producto_id, resumen: `Eliminó la prenda ${antes.nombre_producto}`, detalle: diferencias('producto', antes, null) }, transaction);
      });
      res.json({ message: 'Producto eliminado correctamente' });
    } catch (error) {
      console.error('Error al eliminar producto:', error);
      res.status(500).json({ message: 'No se pudo eliminar la prenda' });
    }
  });

  return router;
};
