const express = require('express');
const router = express.Router();

module.exports = (models) => {
    const { OrderTracking, Order, User } = models;

    // Obtener todos los seguimientos de órdenes
    router.get('/', async (req, res) => {
        try {
            const trackingRecords = await OrderTracking.findAll({
                include: [
                    {
                        model: Order,
                        as: 'Orden',
                        attributes: ['codigo_orden', 'fecha_orden', 'estado']
                    },
                    {
                        model: User,
                        as: 'Usuario',
                        attributes: ['nombre', 'apellido', 'correo_electronico']
                    }
                ]
            });
            res.json(trackingRecords);
        } catch (error) {
            res.status(500).json({ message: 'Error al obtener los seguimientos de órdenes', error: error.message });
        }
    });

    // Obtener un seguimiento de orden específico
    router.get('/:id', async (req, res) => {
        try {
            const trackingRecord = await OrderTracking.findByPk(req.params.id, {
                include: [
                    {
                        model: Order,
                        as: 'Orden',
                        attributes: ['codigo_orden', 'fecha_orden', 'estado']
                    },
                    {
                        model: User,
                        as: 'Usuario',
                        attributes: ['nombre', 'apellido', 'correo_electronico']
                    }
                ]
            });

            if (!trackingRecord) {
                return res.status(404).json({ message: 'Seguimiento de orden no encontrado' });
            }

            res.json(trackingRecord);
        } catch (error) {
            res.status(500).json({ message: 'Error al obtener el seguimiento de orden', error: error.message });
        }
    });

    // Los seguimientos solo se consultan: ninguna pantalla los crea, edita ni borra.

    return router;
};
