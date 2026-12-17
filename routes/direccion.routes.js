// routes/direccion.routes.js: direcciones de envío guardadas. Cada cliente maneja las suyas (hasta 10, una principal);
// el personal con permiso sobre clientes solo las lee, indicando de qué cliente. De quién es cada dirección lo comprueban
// server.js (permisos) y el parámetro :id (middleware/acceso.js); aquí además toda consulta lleva el cliente de la sesión.
const express = require('express');
const { entero } = require('../utils/valores');
const { MAXIMO, validar } = require('../utils/direcciones');

module.exports = (models) => {
    const router = express.Router();
    const { Direccion, sequelize } = models;

    const falla = (res, mensaje, error) => {
        console.error(mensaje, error);
        return res.status(500).json({ message: mensaje });
    };
    const soloElCliente = (res) => res.status(403).json({ message: 'Solo el cliente puede cambiar sus direcciones guardadas' });
    const idValido = (valor) => { const id = entero(valor); return Number.isInteger(id) && id > 0 ? id : null; };

    // Los cambios se hacen de uno en uno: así varios envíos a la vez (un doble clic) no pasan del máximo ni dejan dos principales.
    let ultimo = Promise.resolve();
    const enFila = (tarea) => { const r = ultimo.then(tarea, tarea); ultimo = r.catch(() => {}); return r; };

    // La principal primero y luego las demás, de la más antigua a la más reciente.
    router.get('/', async (req, res) => {
        try {
            const clienteId = req.clienteId || idValido(req.query.cliente_id);
            if (!clienteId) return res.status(400).json({ message: 'Indica de qué cliente quieres las direcciones' });
            res.json(await Direccion.findAll({ where: { cliente_id: clienteId }, order: [['es_principal', 'DESC'], ['direccion_id', 'ASC']] }));
        } catch (error) { falla(res, 'No se pudieron leer las direcciones', error); }
    });

    router.post('/', (req, res) => enFila(() => crear(req, res)));
    router.put('/:id', (req, res) => enFila(() => actualizar(req, res)));
    router.delete('/:id', (req, res) => enFila(() => borrar(req, res)));

    async function crear(req, res) {
        try {
            if (!req.clienteId) return soloElCliente(res);
            const r = validar(req.body);
            if (r.error) return res.status(400).json({ message: r.error, campo: r.campo });
            const { es_principal: pedida, ...datos } = r.datos;
            const nueva = await sequelize.transaction(async (transaction) => {
                const guardadas = await Direccion.count({ where: { cliente_id: req.clienteId }, transaction });
                if (guardadas >= MAXIMO) return null;
                // La primera siempre es la principal; otra solo si se pide, y entonces la anterior deja de serlo.
                const principal = guardadas === 0 || pedida === true;
                if (principal) await Direccion.update({ es_principal: false }, { where: { cliente_id: req.clienteId }, transaction });
                return Direccion.create({ ...datos, cliente_id: req.clienteId, es_principal: principal }, { transaction });
            });
            if (!nueva) return res.status(409).json({ message: `Ya tienes ${MAXIMO} direcciones guardadas. Elimina alguna para agregar otra.` });
            res.status(201).json(nueva);
        } catch (error) { falla(res, 'No se pudo guardar la dirección', error); }
    }

    async function actualizar(req, res) {
        try {
            if (!req.clienteId) return soloElCliente(res);
            const id = idValido(req.params.id);
            if (!id) return res.status(404).json({ message: 'Dirección no encontrada' });
            const r = validar(req.body, { parcial: true });
            if (r.error) return res.status(400).json({ message: r.error, campo: r.campo });
            if (!Object.keys(r.datos).length) return res.status(400).json({ message: 'No hay nada que cambiar' });
            const { es_principal: pedida, ...cambios } = r.datos;
            const resultado = await sequelize.transaction(async (transaction) => {
                const direccion = await Direccion.findOne({ where: { direccion_id: id, cliente_id: req.clienteId }, transaction });
                if (!direccion) return { estado: 404, message: 'Dirección no encontrada' };
                // A la principal no se le quita la marca: se elige otra como principal y esta la pierde sola.
                if (pedida === false && direccion.es_principal) return { estado: 400, message: 'Elige otra dirección como principal en lugar de quitarle la marca a esta', campo: 'es_principal' };
                if (pedida === true && !direccion.es_principal) {
                    await Direccion.update({ es_principal: false }, { where: { cliente_id: req.clienteId }, transaction });
                    cambios.es_principal = true;
                }
                await direccion.update(cambios, { transaction });
                return { direccion };
            });
            if (resultado.estado) return res.status(resultado.estado).json({ message: resultado.message, campo: resultado.campo });
            res.json(resultado.direccion);
        } catch (error) { falla(res, 'No se pudo actualizar la dirección', error); }
    }

    async function borrar(req, res) {
        try {
            if (!req.clienteId) return soloElCliente(res);
            const id = idValido(req.params.id);
            if (!id) return res.status(404).json({ message: 'Dirección no encontrada' });
            const existia = await sequelize.transaction(async (transaction) => {
                const direccion = await Direccion.findOne({ where: { direccion_id: id, cliente_id: req.clienteId }, transaction });
                if (!direccion) return false;
                await direccion.destroy({ transaction });
                // Si era la principal, la marca pasa a la más antigua que quede.
                if (direccion.es_principal) {
                    const siguiente = await Direccion.findOne({ where: { cliente_id: req.clienteId }, order: [['direccion_id', 'ASC']], transaction });
                    if (siguiente) await siguiente.update({ es_principal: true }, { transaction });
                }
                return true;
            });
            if (!existia) return res.status(404).json({ message: 'Dirección no encontrada' });
            res.json({ message: 'Dirección eliminada' });
        } catch (error) { falla(res, 'No se pudo eliminar la dirección', error); }
    }

    return router;
};
