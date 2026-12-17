// routes/orderDetail.routes.js
const express = require('express');
const router = express.Router();

module.exports = (models) => {
    const { OrderDetail, Order, Product } = models;

    // Obtener todos los detalles de órdenes
    router.get('/', async (req, res) => {
        try {
            const orderDetails = await OrderDetail.findAll({
                include: [
                    {
                        model: Order,
                        as: 'Orden', // Ensure this alias matches the defined alias in the model associations
                        attributes: ['orden_id', 'fecha_orden', 'estado']
                    },
                    {
                        model: Product,
                        as: 'Producto', // Ensure this alias matches the defined alias in the model associations
                        attributes: ['nombre_producto', 'precio']
                    }
                ]
            });
            res.json(orderDetails);
        } catch (error) {
            console.error('Error al obtener detalles de órdenes:', error);
            res.status(500).json({
                message: 'Error al obtener detalles de órdenes',
                error: error.message
            });
        }
    });

    // Obtener detalles de una orden específica
    router.get('/orden/:ordenId', async (req, res) => {
        try {
            const orderDetails = await OrderDetail.findAll({
                where: { orden_id: req.params.ordenId },
                include: [
                    {
                        model: Product,
                        as: 'Producto',
                        attributes: ['nombre_producto', 'precio']
                    }
                ]
            });
            if (orderDetails.length === 0) {
                return res.status(404).json({ message: 'No se encontraron detalles para esta orden' });
            }
            res.json(orderDetails);
        } catch (error) {
            console.error('Error al obtener detalles de la orden:', error);
            res.status(500).json({
                message: 'Error al obtener detalles de la orden',
                error: error.message
            });
        }
    });

    // Obtener un detalle específico
    router.get('/:id', async (req, res) => {
        try {
            const orderDetail = await OrderDetail.findByPk(req.params.id, {
                include: [
                    {
                        model: Order,
                        as: 'Orden',
                        attributes: ['orden_id', 'fecha_orden', 'estado']
                    },
                    {
                        model: Product,
                        as: 'Producto',
                        attributes: ['nombre_producto', 'precio']
                    }
                ]
            });
            if (!orderDetail) {
                return res.status(404).json({ message: 'Detalle de orden no encontrado' });
            }
            res.json(orderDetail);
        } catch (error) {
            console.error('Error al obtener detalle de orden:', error);
            res.status(500).json({
                message: 'Error al obtener detalle de orden',
                error: error.message
            });
        }
    });

    // Crear nuevo detalle de orden
    // Las prendas de un pedido se crean al hacer el pedido (/api/order) y no se editan después:
    // cambiarlas aquí dejaría el stock y el total del pedido sin ajustar.

    return router;
};
