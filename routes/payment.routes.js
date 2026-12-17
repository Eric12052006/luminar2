// routes/payment.routes.js
const crypto = require('crypto');
const express = require('express');
const { entero } = require('../utils/valores');
const { actorDe, registrar, pesos } = require('../utils/historial');
const router = express.Router();

module.exports = (models) => {
    const { Payment, Order } = models;

    // Obtener todos los pagos
    router.get('/', async (req, res) => {
        try {
            const payments = await Payment.findAll({
                include: ['Orden']
            });
            res.json(payments);
        } catch (error) {
            res.status(500).json({
                message: 'Error al obtener pagos',
                error: error.message
            });
        }
    });

    // Obtener un pago específico
    router.get('/:id', async (req, res) => {
        try {
            const payment = await Payment.findByPk(req.params.id, {
                include: ['Orden']
            });
            if (!payment) {
                return res.status(404).json({ message: 'Pago no encontrado' });
            }
            res.json(payment);
        } catch (error) {
            res.status(500).json({
                message: 'Error al obtener pago',
                error: error.message
            });
        }
    });

    // Crear nuevo pago
    router.post('/', async (req, res) => {
        try {
            const ordenId = entero(req.body.orden_id);
            if (!ordenId) return res.status(400).json({ message: 'Indica el pedido que se paga' });
            const orden = await models.Order.findByPk(ordenId);
            if (!orden) return res.status(404).json({ message: 'Orden no encontrada' });
            // El monto sale de la orden, no del formulario. Un cliente solo deja el pago pendiente: lo confirma el personal.
            const esCliente = req.usuario && req.usuario.rol_id === 1;
            const estados = ['pendiente', 'completado', 'fallido', 'reembolsado'];
            // Un pedido tiene un solo pago vigente; solo se abre otro si el anterior falló o se reembolsó.
            const vigente = await Payment.findOne({ where: { orden_id: orden.orden_id, estado_pago: ['pendiente', 'completado'] } });
            if (vigente) return res.status(409).json({ message: 'Este pedido ya tiene un pago registrado' });
            if (orden.estado === 'cancelada') return res.status(400).json({ message: 'No se puede pagar un pedido cancelado' });
            const payment = await models.sequelize.transaction(async (transaction) => {
                const creado = await Payment.create({
                    orden_id: orden.orden_id,
                    codigo_pago: `PAG-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(1000, 10000)}`,
                    monto: orden.total,
                    metodo_pago: String(req.body.metodo_pago || '').slice(0, 50),
                    estado_pago: esCliente ? 'pendiente' : (estados.includes(req.body.estado_pago) ? req.body.estado_pago : 'completado'),
                    referencia_transaccion: String(req.body.referencia_transaccion || '').slice(0, 100) || null
                }, { transaction });
                await registrar(models, { orden_id: orden.orden_id, tipo: 'pago', mensaje: 'Pago registrado', estado: orden.estado, detalle: [creado.metodo_pago || 'Sin método', pesos(creado.monto), creado.estado_pago].join(' · ') }, actorDe(req), transaction);
                return creado;
            });
            res.status(201).json(payment);
        } catch (error) {
            res.status(500).json({
                message: 'Error al crear pago',
                error: error.message
            });
        }
    });

    // Actualizar pago
    router.put('/:id', async (req, res) => {
        try {
            const payment = await Payment.findByPk(req.params.id);
            if (!payment) {
                return res.status(404).json({ message: 'Pago no encontrado' });
            }
            const estados = ['pendiente', 'completado', 'fallido', 'reembolsado'];
            const cambios = {};
            if (req.body.estado_pago !== undefined) {
                if (!estados.includes(req.body.estado_pago)) return res.status(400).json({ message: 'El estado del pago no es válido' });
                cambios.estado_pago = req.body.estado_pago;
            }
            if (typeof req.body.metodo_pago === 'string' && req.body.metodo_pago.trim()) cambios.metodo_pago = req.body.metodo_pago.trim().slice(0, 50);
            if (typeof req.body.referencia_transaccion === 'string') cambios.referencia_transaccion = req.body.referencia_transaccion.trim().slice(0, 100) || null;
            if (!Object.keys(cambios).length) return res.status(400).json({ message: 'No hay cambios válidos para guardar' });
            const antes = payment.estado_pago;
            await models.sequelize.transaction(async (transaction) => {
                await payment.update(cambios, { transaction });
                if (cambios.estado_pago && cambios.estado_pago !== antes) {
                    const orden = await Order.findByPk(payment.orden_id, { attributes: ['orden_id', 'estado'], transaction });
                    if (orden) await registrar(models, { orden_id: orden.orden_id, tipo: 'pago', mensaje: `El pago pasó de «${antes}» a «${cambios.estado_pago}»`, estado: orden.estado, detalle: payment.codigo_pago }, actorDe(req), transaction);
                }
            });
            res.json(payment);
        } catch (error) {
            res.status(500).json({
                message: 'Error al actualizar pago',
                error: error.message
            });
        }
    });

    return router;
};

