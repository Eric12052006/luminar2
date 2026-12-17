// routes/order.routes.js
const crypto = require('crypto');
const { entero } = require('../utils/valores');
const { sincronizar, varianteDe, resolverTalla, devolverStock: devolverUnidades } = require('../utils/variantes');
const { limiteDePago } = require('../utils/vencimiento');
const { avisarPedido } = require('../utils/avisosPedido');
const { actorDe, registrar, listar, mensajeEstado, mensajeCreado } = require('../utils/historial');
const { anotar, diferencias } = require('../utils/bitacora');
const { registrarMovimiento } = require('../utils/inventario');
const { CANALES, CANAL_POR_DEFECTO, canalDelPersonal } = require('../utils/canales');
const { textoDeEnvio } = require('../utils/direcciones');
const express = require('express');
const router = express.Router();

module.exports = (models) => {
    const { Order, OrderDetail, Client, User, Product, Cart, Payment, HistorialPedido, Variante, Direccion } = models;

    const ESTADOS = ['pendiente', 'confirmada', 'en proceso', 'enviada', 'entregada', 'cancelada'];
    // A qué estados puede pasar un pedido. Cancelado es definitivo; un entregado solo puede cancelarse (devolución).
    const TRANSICIONES = {
        pendiente: ['confirmada', 'en proceso', 'enviada', 'entregada', 'cancelada'],
        confirmada: ['en proceso', 'enviada', 'entregada', 'cancelada'],
        'en proceso': ['enviada', 'entregada', 'cancelada'],
        enviada: ['entregada', 'cancelada'],
        entregada: ['cancelada'],
        cancelada: []
    };
    const opciones = (texto) => (texto ? String(texto).split(',').map((x) => x.trim()).filter(Boolean) : []);
    // Los productos de un pedido vuelven al inventario, cada uno a su talla (cancelar o eliminar un pedido que seguía descontado).
    const devolverStock = (ordenId, transaction, contexto) => devolverUnidades(models, ordenId, transaction, contexto);
    const rechazo = (res, mensaje, estado = 400) => res.status(estado).json({ message: mensaje });

    // Obtener todas las órdenes
    router.get('/', async (req, res) => {
        try {
            const orders = await Order.findAll({
                where: req.clienteId ? { cliente_id: req.clienteId } : undefined,
                include: [
                    { model: Client, attributes: ['nombre', 'apellido'] },
                    { model: User, as: 'Usuario', attributes: ['nombre', 'apellido'] },
                    { 
                        model: OrderDetail,
                        as: 'Detalles',  // Ensure that this alias matches the alias defined in the association
                        attributes: ['producto_id', 'cantidad', 'talla', 'color'],
                        include: [{ model: Product, as: 'Producto', attributes: ['nombre_producto', 'precio'] }]
                    }
                ]
            });
            res.json(orders);
        } catch (error) {
            console.error('Error al obtener órdenes:', error);
            res.status(500).json({ message: 'Error al obtener órdenes', error: error.message });
        }
    });

    // Obtener una orden específica
    router.get('/:id', async (req, res) => {
        try {
            const order = await Order.findByPk(req.params.id, {
                include: [
                    { model: Client, attributes: ['nombre', 'apellido', 'correo_electronico'] },
                    { model: User, as: 'Usuario', attributes: ['nombre', 'apellido', 'correo_electronico'] },
                    {
                        model: OrderDetail,
                        as: 'Detalles', // Ensure this alias matches the alias in the association
                        include: [{ model: Product, as: 'Producto', attributes: ['nombre_producto', 'precio'] }]
                    }
                ]
            });
            if (!order) return res.status(404).json({ message: 'Orden no encontrada' });
            res.json(order);
        } catch (error) {
            console.error('Error al obtener orden:', error);
            res.status(500).json({ message: 'Error al obtener orden', error: error.message });
        }
    });

    // Línea de tiempo del pedido. El cliente solo la ve en sus propios pedidos (lo comprueba router.param) y sin nombres del personal.
    router.get('/:id/historial', async (req, res) => {
        try {
            const order = await Order.findByPk(req.params.id, { attributes: ['orden_id', 'fecha_orden'] });
            if (!order) return res.status(404).json({ message: 'Orden no encontrada' });
            res.json(await listar(models, order, { paraCliente: !!req.clienteId }));
        } catch (error) {
            console.error('Error al leer el historial del pedido:', error);
            res.status(500).json({ message: 'No se pudo leer el historial del pedido' });
        }
    });

    // Los pedidos se crean de uno en uno: así dos envíos iguales no compiten por el mismo stock ni por la base de datos.
    let ultimoPedido = Promise.resolve();
    const enFila = (tarea) => { const r = ultimoPedido.then(tarea, tarea); ultimoPedido = r.catch(() => {}); return r; };

    // Crear nueva orden
    router.post('/', (req, res) => enFila(() => crearPedido(req, res)).catch((error) => {
        // Un fallo inesperado antes de abrir la transacción (por ejemplo, al leer la dirección guardada) no debe dejar la petición colgada.
        console.error('Error al crear orden:', error);
        if (!res.headersSent) res.status(500).json({ message: 'No se pudo crear el pedido' });
    }));

    async function crearPedido(req, res) {
        const esCliente = !!req.clienteId;

        // La clave de un solo uso evita pedidos duplicados: si ya existe un pedido con ella, se devuelve ese mismo.
        const claveCruda = req.body.clave;
        if (claveCruda !== undefined && claveCruda !== null && (typeof claveCruda !== 'string' || claveCruda.trim().length < 8 || claveCruda.trim().length > 64)) {
            return rechazo(res, 'La clave del pedido no es válida');
        }
        const clave = typeof claveCruda === 'string' ? claveCruda.trim() : null;
        const clienteDeClave = esCliente ? req.clienteId : entero(req.body.cliente_id);
        const yaCreado = async () => {
            const previo = clave ? await Order.findOne({ where: { clave_unica: clave } }) : null;
            if (!previo) return false;
            if (previo.cliente_id !== clienteDeClave) { rechazo(res, 'Esa clave ya se usó en otro pedido', 409); return true; }
            res.status(200).json(previo);
            return true;
        };
        if (await yaCreado()) return;

        const entrada = Array.isArray(req.body.detalles) ? req.body.detalles : [];
        if (!entrada.length) return rechazo(res, 'El pedido no tiene prendas');
        if (entrada.length > 50) return rechazo(res, 'Un pedido admite hasta 50 líneas');

        // La dirección de envío: una guardada del cliente (el pedido copia su texto, y manda sobre cualquier texto escrito) o la que
        // se escribió. Un cliente da una dirección completa; en el mostrador no hace falta.
        let direccion = typeof req.body.direccion_envio === 'string' ? req.body.direccion_envio.trim() : '';
        const guardadaPedida = req.body.direccion_id;
        if (guardadaPedida !== undefined && guardadaPedida !== null && guardadaPedida !== '') {
            const idGuardada = entero(guardadaPedida);
            if (!Number.isInteger(idGuardada) || idGuardada < 1) return rechazo(res, 'La dirección elegida no es válida');
            // Tiene que ser una dirección del cliente del pedido: la de otra persona se trata como si no existiera.
            const guardada = Number.isInteger(clienteDeClave) ? await Direccion.findOne({ where: { direccion_id: idGuardada, cliente_id: clienteDeClave } }) : null;
            if (!guardada) return rechazo(res, 'La dirección elegida no existe. Elige otra.', 404);
            direccion = textoDeEnvio(guardada);
        } else {
            if (esCliente && direccion.length < 8) return rechazo(res, 'Escribe una dirección de envío completa');
            if (!esCliente && !direccion) direccion = 'Venta en mostrador';
            if (direccion.length > 500) return rechazo(res, 'La dirección es demasiado larga (máximo 500 caracteres)');
        }
        const notas = typeof req.body.notas === 'string' ? req.body.notas.trim().slice(0, 500) || null : null;
        // El pedido de un cliente siempre es de la web, diga lo que diga el formulario. El personal indica por dónde entró la venta.
        let canal = 'web';
        if (!esCliente) {
            canal = req.body.canal === undefined || req.body.canal === null ? CANAL_POR_DEFECTO : canalDelPersonal(req.body.canal);
            if (!canal) return rechazo(res, 'El canal de venta no es válido');
        }

        const clienteId = esCliente ? req.clienteId : entero(req.body.cliente_id);
        if (!Number.isInteger(clienteId) || !(await Client.findByPk(clienteId))) return rechazo(res, 'Elige el cliente de la venta');

        const transaction = await models.sequelize.transaction();
        try {
            // Nadie fija precios desde el formulario: se toman de los productos. Se valida y se descuenta el inventario de cada talla en la misma transacción.
            const lineas = [];
            const movimientos = []; // salidas de inventario; se anotan cuando el pedido ya tiene número
            let subtotal = 0;
            for (const d of entrada) {
                const cantidad = entero(d.cantidad);
                const productoId = entero(d.producto_id);
                if (!Number.isInteger(productoId)) { await transaction.rollback(); return rechazo(res, 'Hay una prenda que no es válida'); }
                if (!Number.isInteger(cantidad) || cantidad < 1) { await transaction.rollback(); return rechazo(res, 'Las cantidades deben ser números enteros de 1 en adelante'); }
                const producto = await Product.findByPk(productoId, { transaction, lock: transaction.LOCK.UPDATE });
                if (!producto || producto.estado === 'inactivo') { await transaction.rollback(); return rechazo(res, 'Hay una prenda que ya no está disponible'); }
                // La talla y el color deben ser de la prenda; si no se eligen, se toma la primera talla con unidades y el primer color.
                const variantes = await Variante.findAll({ where: { producto_id: producto.producto_id }, order: [['variante_id', 'ASC']], transaction });
                const elegida = resolverTalla(variantes, d.talla);
                const colores = opciones(producto.color);
                const color = d.color ? String(d.color).trim() : (colores[0] || null);
                if (!elegida || (color && colores.length && !colores.includes(color))) {
                    await transaction.rollback();
                    return rechazo(res, `La talla o el color elegidos no existen en "${producto.nombre_producto}"`);
                }
                // El stock se descuenta de la talla pedida, y se vuelve a leer con bloqueo por si otra línea o pedido la tocó.
                const variante = await varianteDe(models, producto.producto_id, elegida.talla, transaction);
                const nombreTalla = elegida.talla ? ` en talla ${elegida.talla}` : '';
                if (variante.stock < cantidad) {
                    await transaction.rollback();
                    return rechazo(res, `No hay stock suficiente de "${producto.nombre_producto}"${nombreTalla} (quedan ${variante.stock})`);
                }
                const total = Number(producto.precio) * cantidad;
                subtotal += total;
                lineas.push({ producto_id: producto.producto_id, cantidad, precio_unitario: producto.precio, total, talla: elegida.talla || null, color });
                const quedan = variante.stock - cantidad;
                await variante.update({ stock: quedan }, { transaction });
                movimientos.push({ producto, talla: elegida.talla || '', cantidad: -cantidad, stock: quedan, tipo: 'venta', motivo: 'Venta' });
                await sincronizar(models, producto.producto_id, transaction);
            }

            // El personal puede registrar la venta con un estado; un cliente siempre crea el pedido pendiente.
            const estado = !esCliente && ESTADOS.includes(req.body.estado) && req.body.estado !== 'cancelada' ? req.body.estado : 'pendiente';
            const newOrder = await Order.create({
                cliente_id: clienteId,
                usuario_id: esCliente ? null : req.usuario.usuario_id,
                direccion_envio: direccion,
                notas,
                clave_unica: clave,
                canal,
                codigo_orden: `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(1000, 10000)}`,
                subtotal, impuestos: 0, descuento: 0, total: subtotal,
                estado,
                fecha_entrega_real: estado === 'entregada' ? new Date() : null,
                // Un pedido del cliente aparta el stock solo por un plazo; el del mostrador lo registra el personal.
                vence_en: esCliente && estado === 'pendiente' ? limiteDePago() : null
            }, { transaction });
            await OrderDetail.bulkCreate(lineas.map((linea) => ({ ...linea, orden_id: newOrder.orden_id })), { transaction });
            const actor = actorDe(req);
            await registrar(models, { orden_id: newOrder.orden_id, tipo: 'creado', mensaje: mensajeCreado(actor), estado }, actor, transaction);
            for (const m of movimientos) await registrarMovimiento(models, { ...m, orden_id: newOrder.orden_id }, actor, transaction);
            // Las compras de los clientes en la web no son acciones del personal: solo las ventas de mostrador quedan en la bitácora.
            if (!esCliente) await anotar(models, req, { accion: 'pedido.crear', entidad_id: newOrder.orden_id, resumen: `Registró la venta ${newOrder.codigo_orden}`, detalle: diferencias('pedido', null, newOrder.toJSON()) }, transaction);

            await transaction.commit();
            res.status(201).json(newOrder);
            // Solo los pedidos de clientes avisan por correo; las ventas de mostrador las registra el personal en persona.
            if (esCliente) avisarPedido(models, newOrder.orden_id, 'creado');
        } catch (error) {
            await transaction.rollback();
            // Otro servidor creó el mismo pedido un instante antes: se devuelve ese.
            if (error.name === 'SequelizeUniqueConstraintError' && await yaCreado()) return;
            console.error('Error al crear orden:', error);
            res.status(500).json({ message: 'No se pudo crear el pedido' });
        }
    }

    // Volver a pedir: pasa los productos de una orden anterior al carrito
    router.post('/:id/reorder', async (req, res) => {
        try {
            const orden = await Order.findByPk(req.params.id, { include: [{ model: OrderDetail, as: 'Detalles' }] });
            if (!orden) return res.status(404).json({ message: 'Orden no encontrada' });
            // El carrito siempre es del dueño de la orden (el router.param ya comprobó que es del cliente de la sesión).
            const agregadas = [];
            const sinStock = [];
            for (const d of orden.Detalles) {
                const producto = await Product.findByPk(d.producto_id);
                if (!producto) continue;
                const nombre = producto.nombre_producto;
                if (producto.estado !== 'activo') { sinStock.push(nombre); continue; }
                const elegir = (guardado, lista) => (guardado && (!lista.length || lista.includes(guardado)) ? guardado : (lista[0] || null));
                // La misma talla de la vez anterior; si ya no existe, la primera con unidades.
                const variantes = await Variante.findAll({ where: { producto_id: producto.producto_id }, order: [['variante_id', 'ASC']] });
                const variante = resolverTalla(variantes, d.talla && variantes.some((v) => v.talla === d.talla) ? d.talla : undefined);
                if (!variante) { sinStock.push(nombre); continue; }
                const talla = variante.talla || null;
                const color = elegir(d.color, opciones(producto.color));
                const existente = await Cart.findOne({ where: { cliente_id: orden.cliente_id, producto_id: producto.producto_id, talla, color } });
                const enOtras = (await Cart.sum('cantidad', { where: { cliente_id: orden.cliente_id, producto_id: producto.producto_id, talla } })) || 0;
                if (enOtras + d.cantidad > variante.stock) { sinStock.push(nombre); continue; }
                const total = (existente ? existente.cantidad : 0) + d.cantidad;
                if (existente) await existente.update({ cantidad: total, fecha_modificacion: new Date() });
                else await Cart.create({ cliente_id: orden.cliente_id, producto_id: producto.producto_id, talla, color, cantidad: d.cantidad, fecha_agregado: new Date(), fecha_modificacion: new Date() });
                agregadas.push({ producto_id: producto.producto_id, nombre, cantidad: d.cantidad });
            }
            const unidades = agregadas.reduce((s, a) => s + a.cantidad, 0);
            res.json({ success: true, message: 'Productos agregados al carrito', cantidad: agregadas.length, unidades, agregadas, sinStock });
        } catch (error) {
            console.error('Error al volver a pedir:', error);
            res.status(500).json({ message: 'No se pudo volver a pedir esta orden' });
        }
    });

    // Actualizar orden: solo cambian el estado, las notas, la dirección y las fechas de entrega. Las prendas y el total no se editan.
    router.put('/:id', async (req, res) => {
        if (req.body.detalles !== undefined) {
            return rechazo(res, 'Las prendas de un pedido no se pueden editar: cancélalo y crea uno nuevo.');
        }
        const transaction = await models.sequelize.transaction();
        try {
            const order = await Order.findByPk(req.params.id, { transaction });
            if (!order) {
                await transaction.rollback();
                return res.status(404).json({ message: 'Orden no encontrada' });
            }
            const cambios = {};
            let hayCampos = false;

            if (req.body.estado !== undefined) {
                hayCampos = true;
                const nuevo = req.body.estado;
                if (!ESTADOS.includes(nuevo)) { await transaction.rollback(); return rechazo(res, 'El estado del pedido no es válido'); }
                if (nuevo !== order.estado) {
                    if (!TRANSICIONES[order.estado].includes(nuevo)) {
                        await transaction.rollback();
                        return rechazo(res, `Un pedido ${order.estado} no puede pasar a ${nuevo}`);
                    }
                    if (nuevo === 'cancelada') await devolverStock(order.orden_id, transaction, { actor: actorDe(req), motivo: 'Pedido cancelado' });
                    if (nuevo === 'entregada') cambios.fecha_entrega_real = new Date();
                    cambios.estado = nuevo;
                    if (nuevo !== 'pendiente') cambios.vence_en = null; // el personal ya lo atendió: deja de vencer
                }
            }
            if (req.body.notas !== undefined) {
                hayCampos = true;
                cambios.notas = typeof req.body.notas === 'string' ? req.body.notas.trim().slice(0, 500) || null : null;
            }
            if (req.body.canal !== undefined) {
                hayCampos = true;
                const canal = canalDelPersonal(req.body.canal);
                if (!canal) { await transaction.rollback(); return rechazo(res, 'El canal de venta no es válido'); }
                // "web" es un hecho (el cliente compró en la página): reasignarlo falsearía los reportes por canal.
                if (order.canal === 'web') { await transaction.rollback(); return rechazo(res, 'Un pedido hecho en la web no cambia de canal'); }
                cambios.canal = canal;
            }
            if (req.body.direccion_envio !== undefined) {
                hayCampos = true;
                const direccion = typeof req.body.direccion_envio === 'string' ? req.body.direccion_envio.trim() : '';
                if (!direccion || direccion.length > 500) { await transaction.rollback(); return rechazo(res, 'La dirección de envío no es válida'); }
                cambios.direccion_envio = direccion;
            }
            let cambioFechas = false;
            for (const campo of ['fecha_entrega_estimada', 'fecha_entrega_real']) {
                if (req.body[campo] === undefined) continue;
                hayCampos = true;
                const fecha = req.body[campo] ? new Date(req.body[campo]) : null;
                if (fecha && Number.isNaN(fecha.getTime())) { await transaction.rollback(); return rechazo(res, 'La fecha no es válida'); }
                if ((fecha ? fecha.getTime() : null) !== (order[campo] ? new Date(order[campo]).getTime() : null)) cambioFechas = true;
                cambios[campo] = fecha;
            }
            if (!hayCampos) { await transaction.rollback(); return rechazo(res, 'No hay cambios válidos que aplicar'); }

            const estadoAnterior = order.estado;
            // Qué cambió de verdad (un valor igual al que ya había no deja huella en el historial).
            const anotaciones = [];
            if (cambios.estado && cambios.estado !== estadoAnterior) anotaciones.push({ tipo: 'estado', mensaje: mensajeEstado(estadoAnterior, cambios.estado), estado: cambios.estado, estado_anterior: estadoAnterior });
            if (cambios.notas !== undefined && cambios.notas !== (order.notas || null)) anotaciones.push({ tipo: 'edicion', mensaje: 'Se actualizó la nota del pedido' });
            if (cambios.canal !== undefined && cambios.canal !== order.canal) anotaciones.push({ tipo: 'edicion', mensaje: `Se cambió el canal de venta a ${CANALES[cambios.canal]}` });
            if (cambios.direccion_envio !== undefined && cambios.direccion_envio !== order.direccion_envio) anotaciones.push({ tipo: 'edicion', mensaje: 'Se actualizó la dirección de envío' });
            if (cambioFechas) anotaciones.push({ tipo: 'edicion', mensaje: 'Se actualizaron las fechas de entrega' });
            const fotoAntes = order.toJSON();
            await order.update(cambios, { transaction });
            const detalle = diferencias('pedido', fotoAntes, order.toJSON());
            if (detalle) await anotar(models, req, { accion: 'pedido.editar', entidad_id: order.orden_id, resumen: `Editó el pedido ${order.codigo_orden}`, detalle }, transaction);
            for (const nota of anotaciones) await registrar(models, { orden_id: order.orden_id, estado: order.estado, ...nota }, actorDe(req), transaction);
            await transaction.commit();
            res.json(order);
            if (cambios.estado && cambios.estado !== estadoAnterior) avisarPedido(models, order.orden_id, cambios.estado);
        } catch (error) {
            await transaction.rollback();
            console.error('Error al actualizar orden:', error);
            res.status(500).json({ message: 'No se pudo actualizar el pedido' });
        }
    });

    // Eliminar orden: si seguía descontando inventario, las prendas vuelven al stock.
    router.delete('/:id', async (req, res) => {
        const transaction = await models.sequelize.transaction();
        try {
            const order = await Order.findByPk(req.params.id, { transaction });
            if (!order) { await transaction.rollback(); return res.status(404).json({ message: 'Orden no encontrada' }); }
            if (order.estado !== 'cancelada') await devolverStock(order.orden_id, transaction, { actor: actorDe(req), motivo: 'Pedido eliminado' });
            for (const modelo of [OrderDetail, Payment, HistorialPedido]) {
                if (modelo) await modelo.destroy({ where: { orden_id: order.orden_id }, transaction });
            }
            // Eliminar un pedido borra su historial: la bitácora conserva quién lo hizo y qué pedido era.
            const fotoAntes = order.toJSON();
            await order.destroy({ transaction });
            await anotar(models, req, { accion: 'pedido.eliminar', entidad_id: fotoAntes.orden_id, resumen: `Eliminó el pedido ${fotoAntes.codigo_orden}`, detalle: diferencias('pedido', fotoAntes, null) }, transaction);
            await transaction.commit();
            res.json({ message: 'Orden eliminada correctamente' });
        } catch (error) {
            await transaction.rollback();
            console.error('Error al eliminar orden:', error);
            res.status(500).json({ message: 'No se pudo eliminar el pedido' });
        }
    });

    // Obtener conteo total de items en el carrito por cliente
    router.get('/cart/count', async (req, res) => {
        try {
            const clienteId = req.query.clienteId; // Assume clienteId is passed as a query parameter

            if (!clienteId) {
                return res.status(400).json({ message: 'Cliente ID es requerido' });
            }

            // Sumar la columna `cantidad` para obtener el total de items en el carrito del cliente
            const cartCount = await Cart.sum('cantidad', {
                where: { cliente_id: clienteId }
            });

            res.json({ count: cartCount || 0 }); // Return 0 if no items found
        } catch (error) {
            console.error('Error al obtener conteo de items del carrito:', error);
            res.status(500).json({
                message: 'Error al obtener conteo de items del carrito',
                error: error.message
            });
        }
    });
    
    return router;
};
