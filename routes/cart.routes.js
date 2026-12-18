const express = require('express');
const router = express.Router();
const { entero } = require('../utils/valores');
const { resolverTalla } = require('../utils/variantes');

module.exports = (models) => {
    const { Cart, Product, Client, Variante, FotoProducto } = models; // Importa Product y Client para las asociaciones correctas
    const { Op } = require('sequelize');

    const opciones = (texto) => (texto ? String(texto).split(',').map((x) => x.trim()).filter(Boolean) : []);
    // Unidades de la misma talla que ya hay en el carrito en otros colores: el límite del stock es por talla, no por fila.
    const enOtrasFilas = async (cliente_id, producto_id, talla, exceptoId) => {
        const donde = { cliente_id, producto_id, talla: talla || null };
        if (exceptoId) donde.carrito_id = { [Op.ne]: exceptoId };
        return (await Cart.sum('cantidad', { where: donde })) || 0;
    };
    const variantesDe = (producto_id) => Variante.findAll({ where: { producto_id }, order: [['variante_id', 'ASC']] });
    const unidadesDe = (variante) => (variante ? variante.stock : 0);
    const faltaStock = (variante) => (variante && variante.talla
        ? `Solo quedan ${variante.stock} unidades de la talla ${variante.talla}`
        : `Solo quedan ${unidadesDe(variante)} unidades de esta prenda`);

    // Obtener todos los items del carrito
    router.get('/', async (req, res) => {
        try {
            const cartItems = await Cart.findAll({
                include: [
                    { model: Client, as: 'Cliente' },  // Carga la información del cliente
                    { model: Product, as: 'Producto', include: [{ model: Variante, as: 'Variantes', attributes: ['talla', 'stock'] }, { model: FotoProducto, as: 'Fotos', attributes: ['foto_id', 'ruta', 'color', 'orden'] }] } // Usa el alias 'Producto' para cargar el producto
                ]
            });
            res.json(cartItems);
        } catch (error) {
            res.status(500).json({
                message: 'Error al obtener items del carrito',
                error: error.message
            });
        } 
    });

    // Obtener items del carrito por cliente
    router.get('/cliente/:clienteId', async (req, res) => { 
        try {
            const cartItems = await Cart.findAll({
                where: { cliente_id: req.params.clienteId },
                include: [{ model: Product, as: 'Producto', include: [{ model: Variante, as: 'Variantes', attributes: ['talla', 'stock'] }, { model: FotoProducto, as: 'Fotos', attributes: ['foto_id', 'ruta', 'color', 'orden'] }] }]  // Alias 'Producto' en la relación con Product
            });

            res.json(cartItems);
        } catch (error) {
            console.error("Error ", error);
            res.status(500).json({
                message: 'Error al obtener items del carrito',
                error: error.message
            });
        }
    });

    // Agregar item al carrito
    router.post('/cart', async (req, res) => {
        try {
            const { talla, color } = req.body;
            const producto_id = entero(req.body.producto_id);
            // Un cliente solo agrega a su propio carrito.
            const cliente_id = entero(req.clienteId || req.body.cliente_id);
            const cantidad = req.body.cantidad === undefined ? 1 : entero(req.body.cantidad);
            if (!cliente_id || !producto_id || !Number.isInteger(cantidad) || cantidad < 1) {
                return res.status(400).json({ message: 'Faltan datos para agregar al carrito' });
            }

            const producto = await models.Product.findByPk(producto_id);
            if (!producto || producto.estado === 'inactivo') {
                return res.status(404).json({ message: 'La prenda no está disponible' });
            }
            if (producto.estado === 'agotado' || !(producto.cantidad_stock > 0)) {
                return res.status(400).json({ message: 'Esta prenda está agotada' });
            }
            if (!(await Client.findByPk(cliente_id))) return res.status(400).json({ message: 'El cliente no existe' });

            // La talla y el color deben ser de la prenda; si no se eligen, se toma la primera talla con unidades y el primer color.
            const variante = resolverTalla(await variantesDe(producto_id), talla);
            const colores = opciones(producto.color);
            const colorElegido = color ? String(color).trim() : (colores[0] || null);
            if (!variante || (colorElegido && colores.length && !colores.includes(colorElegido))) {
                return res.status(400).json({ message: 'La talla o el color elegidos no existen en esta prenda' });
            }
            if (variante.stock < 1) {
                return res.status(400).json({ message: variante.talla ? `La talla ${variante.talla} está agotada` : 'Esta prenda está agotada' });
            }
            const tallaElegida = variante.talla || null;

            // Si ya está en el carrito con la misma talla y color, se suma la cantidad en lugar de repetir la fila.
            const existente = await Cart.findOne({ where: { cliente_id, producto_id, talla: tallaElegida, color: colorElegido } });
            const total = (existente ? existente.cantidad : 0) + cantidad;
            const otras = await enOtrasFilas(cliente_id, producto_id, tallaElegida, existente && existente.carrito_id);
            if (total + otras > variante.stock) {
                return res.status(400).json({ message: faltaStock(variante) });
            }
            if (existente) {
                await existente.update({ cantidad: total, fecha_modificacion: new Date() });
                return res.status(200).json(existente);
            }
            const cartItem = await Cart.create({
                cliente_id, producto_id, cantidad, talla: tallaElegida, color: colorElegido,
                fecha_agregado: new Date(),
                fecha_modificacion: new Date()
            });
            res.status(201).json(cartItem);
        } catch (error) {
            res.status(500).json({ message: 'Error al agregar item al carrito' });
        }
    });

    // Actualizar cantidad de item
    router.put('/:id', async (req, res) => {
        try {
            const cartItem = await Cart.findByPk(req.params.id);
            if (!cartItem) {
                return res.status(404).json({ message: 'Item no encontrado' });
            }
            const cantidad = entero(req.body.cantidad);
            if (!Number.isInteger(cantidad) || cantidad < 1) {
                return res.status(400).json({ message: 'La cantidad debe ser un número entero de 1 en adelante' });
            }
            const producto = await Product.findByPk(cartItem.producto_id);
            if (!producto || producto.estado === 'inactivo') {
                return res.status(400).json({ message: 'Esta prenda ya no está disponible' });
            }
            const variante = (await variantesDe(cartItem.producto_id)).find((v) => v.talla === (cartItem.talla || ''));
            if (!variante) return res.status(400).json({ message: 'Esa talla ya no existe en esta prenda: quita la prenda del carrito' });
            const otras = await enOtrasFilas(cartItem.cliente_id, cartItem.producto_id, cartItem.talla, cartItem.carrito_id);
            if (cantidad + otras > variante.stock) {
                return res.status(400).json({ message: faltaStock(variante) });
            }

            await cartItem.update({ cantidad });
            res.json(cartItem);
        } catch (error) {
            console.error('Error al actualizar la cantidad del carrito:', error.message);
            res.status(500).json({ message: 'Error al actualizar item del carrito' });
        }
    });

    // Eliminar item del carrito
    router.delete('/:id', async (req, res) => {
        try {
            const cartItem = await Cart.findByPk(req.params.id);
            if (!cartItem) {
                return res.status(404).json({ message: 'Item no encontrado' });
            }
            await cartItem.destroy();
            res.json({ message: 'Item eliminado del carrito' });
        } catch (error) {
            console.error('Error al eliminar item del carrito:', error.message);
            res.status(500).json({ message: 'Error al eliminar item del carrito' });
        }
    });

    // Obtener conteo de items en el carrito por cliente
    router.get('/count/:clienteId', async (req, res) => {
        try {
            const cartCount = await Cart.count({
                where: { cliente_id: req.params.clienteId }
            });
            res.json({ count: cartCount });
        } catch (error) {
            console.error('Error al contar items del carrito:', error.message);
            res.status(500).json({ message: 'Error al obtener conteo de items del carrito' });
        }
    });

    // Actualizar talla de item
    router.put('/:id/talla', async (req, res) => {
        try {
            const cartItem = await Cart.findByPk(req.params.id);
            if (!cartItem) {
                return res.status(404).json({ message: 'Item no encontrado' });
            }
            
            const variantes = await variantesDe(cartItem.producto_id);
            const permitidas = variantes.filter((v) => v.talla);
            const elegida = String(req.body.talla || '').trim();
            const variante = variantes.find((v) => v.talla === elegida);
            if (!variante || (permitidas.length && !elegida)) {
                return res.status(400).json({ message: 'Esa talla no está disponible para esta prenda' });
            }
            if (elegida !== (cartItem.talla || '')) {
                // La nueva talla debe tener unidades para lo que ya hay en el carrito.
                const otras = await enOtrasFilas(cartItem.cliente_id, cartItem.producto_id, elegida, cartItem.carrito_id);
                if (cartItem.cantidad + otras > variante.stock) {
                    return res.status(400).json({ message: variante.stock < 1 ? `La talla ${elegida} está agotada` : faltaStock(variante) });
                }
                const repetida = await Cart.findOne({ where: { cliente_id: cartItem.cliente_id, producto_id: cartItem.producto_id, talla: elegida || null, color: cartItem.color, carrito_id: { [Op.ne]: cartItem.carrito_id } } });
                if (repetida) return res.status(400).json({ message: 'Ya tienes esa talla en el carrito: cambia su cantidad en esa fila' });
            }
            await cartItem.update({ talla: elegida || null });
            res.json(cartItem);
        } catch (error) {
            console.error('Error en el controlador:', error.message);
            res.status(500).json({ message: 'Error al actualizar talla del carrito' });
        }
    });

    // Actualizar color de item
    router.put('/:id/color', async (req, res) => {
        try {
            const cartItem = await Cart.findByPk(req.params.id);
            if (!cartItem) {
                return res.status(404).json({ message: 'Item no encontrado' });
            }
            
            const producto = await Product.findByPk(cartItem.producto_id);
            const permitidas = String((producto && producto.color) || '').split(',').map((v) => v.trim()).filter(Boolean);
            const elegida = String(req.body.color || '').trim();
            if (permitidas.length && !permitidas.includes(elegida)) {
                return res.status(400).json({ message: 'Esa opción de color no está disponible para esta prenda' });
            }
            const repetida = await Cart.findOne({ where: { cliente_id: cartItem.cliente_id, producto_id: cartItem.producto_id, talla: cartItem.talla, color: elegida || null, carrito_id: { [Op.ne]: cartItem.carrito_id } } });
            if (repetida) return res.status(400).json({ message: 'Ya tienes ese color en el carrito: cambia su cantidad en esa fila' });
            await cartItem.update({ color: elegida || null });
            res.json(cartItem);
        } catch (error) {
            console.error('Error en el controlador:', error.message);
            res.status(500).json({ message: 'Error al actualizar color del carrito' });
        }
    });


    return router;
};
