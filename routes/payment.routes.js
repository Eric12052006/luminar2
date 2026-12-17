// routes/payment.routes.js
const crypto = require('crypto');
const express = require('express');
const { entero } = require('../utils/valores');
const { actorDe, registrar, pesos } = require('../utils/historial');
const { anotar, diferencias } = require('../utils/bitacora');
const { METODOS, POR_CONFIRMAR, metodoDe } = require('../utils/canales');
const router = express.Router();

module.exports = (models) => {
    const { Payment, Order } = models;
    const MENSAJE_METODO = `Elige un método de pago válido (${METODOS.join(', ')})`;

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
            // El pago de un cliente queda "por confirmar" hasta que el personal revise el dinero; el personal elige el método de la lista.
            const metodo = esCliente ? POR_CONFIRMAR : metodoDe(req.body.metodo_pago);
            if (!metodo) return res.status(400).json({ message: MENSAJE_METODO });
            // Un pedido tiene un solo pago vigente; solo se abre otro si el anterior falló o se reembolsó.
            const vigente = await Payment.findOne({ where: { orden_id: orden.orden_id, estado_pago: ['pendiente', 'completado'] } });
            if (vigente) return res.status(409).json({ message: 'Este pedido ya tiene un pago registrado' });
            if (orden.estado === 'cancelada') return res.status(400).json({ message: 'No se puede pagar un pedido cancelado' });
            const payment = await models.sequelize.transaction(async (transaction) => {
                const creado = await Payment.create({
                    orden_id: orden.orden_id,
                    codigo_pago: `PAG-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(1000, 10000)}`,
                    monto: orden.total,
                    metodo_pago: metodo,
                    estado_pago: esCliente ? 'pendiente' : (estados.includes(req.body.estado_pago) ? req.body.estado_pago : 'completado'),
                    referencia_transaccion: String(req.body.referencia_transaccion || '').slice(0, 100) || null
                }, { transaction });
                await registrar(models, { orden_id: orden.orden_id, tipo: 'pago', mensaje: 'Pago registrado', estado: orden.estado, detalle: [creado.metodo_pago || 'Sin método', pesos(creado.monto), creado.estado_pago].join(' · ') }, actorDe(req), transaction);
                // El pago que deja un cliente al comprar no es una acción del personal; el que registra el personal sí.
                if (!esCliente) await anotar(models, req, { accion: 'pago.crear', entidad_id: creado.pago_id, resumen: `Registró el pago ${creado.codigo_pago} del pedido ${orden.codigo_orden}`, detalle: diferencias('pago', null, creado.toJSON()) }, transaction);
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
            if (req.body.metodo_pago !== undefined) {
                const metodo = metodoDe(req.body.metodo_pago);
                if (!metodo) return res.status(400).json({ message: MENSAJE_METODO });
                cambios.metodo_pago = metodo;
            }
            if (typeof req.body.referencia_transaccion === 'string') cambios.referencia_transaccion = req.body.referencia_transaccion.trim().slice(0, 100) || null;
            if (!Object.keys(cambios).length) return res.status(400).json({ message: 'No hay cambios válidos para guardar' });
            // Un pago completado tiene que decir con qué se pagó: si no, los reportes por método quedan con dinero "por confirmar".
            const metodoFinal = cambios.metodo_pago || payment.metodo_pago;
            if (cambios.estado_pago === 'completado' && (!metodoFinal || metodoFinal === POR_CONFIRMAR)) {
                return res.status(400).json({ message: `Indica con qué método se pagó. ${MENSAJE_METODO}` });
            }
            const antes = payment.estado_pago;
            const metodoAntes = payment.metodo_pago;
            const fotoAntes = payment.toJSON();
            await models.sequelize.transaction(async (transaction) => {
                await payment.update(cambios, { transaction });
                const detalle = diferencias('pago', fotoAntes, payment.toJSON());
                if (detalle) await anotar(models, req, { accion: 'pago.editar', entidad_id: payment.pago_id, resumen: `Editó el pago ${payment.codigo_pago}`, detalle }, transaction);
                // Un solo evento por cambio: si cambian el estado y el método a la vez, el método va en el detalle.
                const cambioEstado = cambios.estado_pago && cambios.estado_pago !== antes;
                const cambioMetodo = cambios.metodo_pago && cambios.metodo_pago !== metodoAntes;
                if (cambioEstado || cambioMetodo) {
                    const orden = await Order.findByPk(payment.orden_id, { attributes: ['orden_id', 'estado'], transaction });
                    const mensaje = cambioEstado ? `El pago pasó de «${antes}» a «${cambios.estado_pago}»` : `El método de pago pasó de «${metodoAntes || 'sin método'}» a «${cambios.metodo_pago}»`;
                    if (orden) await registrar(models, { orden_id: orden.orden_id, tipo: 'pago', mensaje, estado: orden.estado, detalle: [payment.codigo_pago, payment.metodo_pago].filter(Boolean).join(' · ') }, actorDe(req), transaction);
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

