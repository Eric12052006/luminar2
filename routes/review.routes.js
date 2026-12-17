const express = require('express');
const { entero } = require('../utils/valores');
const { anotar, diferencias } = require('../utils/bitacora');
const router = express.Router();

const PERSONAL = [2, 3];

module.exports = (models) => {
    const { Review, Client, Order, OrderDetail } = models;

    // Reseñas de una prenda con su promedio. Es pública y solo muestra nombre e inicial del apellido.
    router.get('/producto/:id', async (req, res) => {
        try {
            const filas = await Review.findAll({
                where: { producto_id: req.params.id },
                include: [{ model: Client, as: 'Cliente', attributes: ['nombre', 'apellido'] }],
                order: [['fecha', 'DESC']],
            });
            const resenas = filas.map((r) => ({
                resena_id: r.resena_id,
                cliente_id: r.cliente_id,
                calificacion: r.calificacion,
                comentario: r.comentario,
                fecha: r.fecha,
                autor: r.Cliente ? `${r.Cliente.nombre} ${(r.Cliente.apellido || '').charAt(0)}.`.trim() : 'Cliente',
            }));
            const total = resenas.length;
            const promedio = total ? Math.round((resenas.reduce((s, r) => s + r.calificacion, 0) / total) * 10) / 10 : 0;
            res.json({ promedio, total, resenas });
        } catch (error) {
            res.status(500).json({ message: 'No se pudieron cargar las reseñas' });
        }
    });

    // ¿Puede esta persona opinar? Solo quien ya recibió la prenda (pedido entregado).
    async function compro(clienteId, productoId) {
        const pedidos = await Order.findAll({ where: { cliente_id: clienteId }, attributes: ['orden_id', 'estado'] });
        const validos = pedidos.filter((p) => p.estado === 'entregada').map((p) => p.orden_id);
        if (!validos.length) return false;
        const linea = await OrderDetail.findOne({ where: { orden_id: validos, producto_id: productoId } });
        return Boolean(linea);
    }

    router.get('/puede/:id', async (req, res) => {
        if (!req.clienteId) return res.json({ puede: false, motivo: 'Solo los clientes pueden opinar' });
        const puede = await compro(req.clienteId, req.params.id);
        const propia = await Review.findOne({ where: { cliente_id: req.clienteId, producto_id: req.params.id } });
        res.json({ puede, motivo: puede ? '' : 'Podrás opinar cuando recibas esta prenda', propia });
    });

    // Crear o actualizar mi reseña.
    router.post('/', async (req, res) => {
        try {
            if (!req.clienteId) return res.status(403).json({ message: 'Solo los clientes pueden opinar' });
            const producto_id = entero(req.body.producto_id);
            const calificacion = entero(req.body.calificacion);
            const comentario = String(req.body.comentario || '').trim().slice(0, 600);
            if (!producto_id || !Number.isInteger(calificacion) || calificacion < 1 || calificacion > 5) {
                return res.status(400).json({ message: 'Elige una calificación de 1 a 5 estrellas' });
            }
            if (!(await compro(req.clienteId, producto_id))) {
                return res.status(403).json({ message: 'Podrás opinar cuando recibas esta prenda' });
            }
            const existente = await Review.findOne({ where: { cliente_id: req.clienteId, producto_id } });
            if (existente) {
                await existente.update({ calificacion, comentario, fecha: new Date() });
                return res.json(existente);
            }
            const nueva = await Review.create({ cliente_id: req.clienteId, producto_id, calificacion, comentario });
            res.status(201).json(nueva);
        } catch (error) {
            res.status(500).json({ message: 'No se pudo guardar la reseña' });
        }
    });

    // Borrar: la autora o el personal.
    router.delete('/:id', async (req, res) => {
        try {
            const r = await Review.findByPk(req.params.id);
            if (!r) return res.status(404).json({ message: 'Reseña no encontrada' });
            const esPersonal = req.usuario && PERSONAL.includes(req.usuario.rol_id);
            if (!esPersonal && String(r.cliente_id) !== String(req.clienteId)) return res.status(403).json({ message: 'No puedes borrar esta reseña' });
            // Solo la moderación (el personal borra la reseña de otra persona) queda en la bitácora; que la autora borre la suya no.
            const moderacion = esPersonal && String(r.cliente_id) !== String(req.clienteId);
            const antes = r.toJSON();
            await r.destroy();
            if (moderacion) {
                const prenda = await models.Product.findByPk(antes.producto_id, { attributes: ['nombre_producto'], raw: true });
                await anotar(models, req, { accion: 'resena.eliminar', entidad_id: antes.resena_id, resumen: `Eliminó una reseña de la prenda ${prenda ? prenda.nombre_producto : `n.º ${antes.producto_id}`}`, detalle: diferencias('resena', antes, null) });
            }
            res.json({ message: 'Reseña eliminada' });
        } catch (error) {
            res.status(500).json({ message: 'No se pudo eliminar la reseña' });
        }
    });

    return router;
};
