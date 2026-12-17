// Clientes: la ficha de cada comprador. El correo de la ficha es el de su cuenta y solo cambia desde el perfil de la cuenta.
const express = require('express');
const router = express.Router();
const { normalizarCorreo, correoValido, porCorreo } = require('../utils/correo');
const { actorDe } = require('../utils/historial');
const bitacora = require('../utils/bitacora');
const consentimiento = require('../utils/consentimiento');

module.exports = (models) => {
    const { Client, User, Order, Cart, Wishlist, Direccion, sequelize } = models;

    const falla = (res, mensaje, error) => {
        console.error(mensaje, error);
        return res.status(500).json({ message: mensaje });
    };
    const texto = (valor, largo) => (typeof valor === 'string' ? valor.trim().slice(0, largo) : '');
    const GENEROS = ['M', 'F', 'Otro'];

    // Solo se aceptan estos datos desde los formularios.
    function datosDelCuerpo(cuerpo) {
        const datos = {};
        if (cuerpo.nombre !== undefined) datos.nombre = texto(cuerpo.nombre, 100);
        if (cuerpo.apellido !== undefined) datos.apellido = texto(cuerpo.apellido, 100);
        if (cuerpo.telefono !== undefined) datos.telefono = texto(cuerpo.telefono, 15) || null;
        if (cuerpo.direccion !== undefined) datos.direccion = texto(cuerpo.direccion, 500) || null;
        if (cuerpo.ciudad !== undefined) datos.ciudad = texto(cuerpo.ciudad, 100) || null;
        if (cuerpo.codigo_postal !== undefined) datos.codigo_postal = texto(cuerpo.codigo_postal, 10) || null;
        if (cuerpo.genero !== undefined) datos.genero = GENEROS.includes(cuerpo.genero) ? cuerpo.genero : null;
        return datos;
    }

    // Cada cliente con la constancia de que aceptó las políticas (null si no hay: los anteriores a esta función aparecen "sin registro").
    // La constancia puede estar en su ficha (cliente de mostrador) o en su cuenta (se registró solo): se unen por el correo.
    async function conConsentimiento(clientes) {
        const cuentas = await User.findAll({
            where: clientes.length === 1 ? porCorreo(clientes[0].correo_electronico) : undefined,
            attributes: ['usuario_id', 'correo_electronico'], raw: true,
        });
        const cuentaPorCorreo = new Map(cuentas.map((u) => [normalizarCorreo(u.correo_electronico), u.usuario_id]));
        const vigentes = await consentimiento.vigentesDe(models, clientes.map((c) => ({
            clave: c.cliente_id, cliente_id: c.cliente_id, usuario_id: cuentaPorCorreo.get(normalizarCorreo(c.correo_electronico)) || null,
        })));
        return clientes.map((c) => ({ ...c.toJSON(), consentimiento: vigentes.get(c.cliente_id) }));
    }

    router.get('/', async (req, res) => {
        try {
            res.json(await conConsentimiento(await Client.findAll()));
        } catch (error) { falla(res, 'Error al obtener clientes', error); }
    });

    router.get('/:id', async (req, res) => {
        try {
            const client = await Client.findByPk(req.params.id);
            if (!client) return res.status(404).json({ message: 'Cliente no encontrado' });
            res.json((await conConsentimiento([client]))[0]);
        } catch (error) { falla(res, 'Error al obtener cliente', error); }
    });

    router.post('/', async (req, res) => {
        try {
            const datos = datosDelCuerpo(req.body);
            const correo = normalizarCorreo(req.body.correo_electronico);
            if (!datos.nombre || !datos.apellido || !correo) {
                return res.status(400).json({ message: 'Nombre, apellido y correo electrónico son obligatorios' });
            }
            if (!correoValido(correo)) return res.status(400).json({ message: 'El correo electrónico no es válido' });
            // Un cliente que crea su propia ficha ya aceptó las políticas al registrarse. Al de mostrador lo registra el personal,
            // y tiene que confirmar que esa persona autorizó el uso de sus datos: queda anotado quién lo confirmó.
            const propia = !!req.usuario && req.usuario.rol_id === 1;
            if (!propia && req.body.autoriza_datos !== true) {
                return res.status(400).json({ message: 'Confirma que el cliente autoriza el uso de sus datos personales' });
            }
            if (await Client.findOne({ where: porCorreo(correo) })) {
                return res.status(409).json({ message: 'Ya existe un cliente con ese correo electrónico' });
            }
            const client = await sequelize.transaction(async (transaction) => {
                const creado = await Client.create({ ...datos, correo_electronico: correo, fecha_registro: new Date() }, { transaction });
                if (!propia) {
                    await consentimiento.registrar(models, { cliente_id: creado.cliente_id, correo, origen: 'mostrador', responsable: actorDe(req).responsable }, transaction);
                    await bitacora.anotar(models, req, { accion: 'cliente.crear', entidad_id: creado.cliente_id, resumen: `Creó al cliente ${bitacora.nombreDe(creado)}` }, transaction);
                }
                return creado;
            });
            res.status(201).json(client);
        } catch (error) { falla(res, 'Error al crear cliente', error); }
    });

    router.put('/:id', async (req, res) => {
        try {
            const client = await Client.findByPk(req.params.id);
            if (!client) return res.status(404).json({ message: 'Cliente no encontrado' });
            const datos = datosDelCuerpo(req.body);
            if (('nombre' in datos && !datos.nombre) || ('apellido' in datos && !datos.apellido)) {
                return res.status(400).json({ message: 'El nombre y el apellido no pueden quedar vacíos' });
            }
            if (!Object.keys(datos).length && req.body.correo_electronico === undefined) {
                return res.status(400).json({ message: 'Debe proporcionar al menos un campo para actualizar' });
            }
            // El correo identifica la cuenta: si cambia, se cambia desde el perfil de la cuenta.
            const nuevoCorreo = normalizarCorreo(req.body.correo_electronico);
            if (nuevoCorreo && nuevoCorreo !== normalizarCorreo(client.correo_electronico)) {
                const cuenta = await User.findOne({ where: porCorreo(client.correo_electronico) });
                if (cuenta) return res.status(400).json({ message: 'Este cliente tiene una cuenta: su correo se cambia desde el perfil de la cuenta' });
                if (!correoValido(nuevoCorreo)) return res.status(400).json({ message: 'El correo electrónico no es válido' });
                if (await Client.findOne({ where: porCorreo(nuevoCorreo) })) {
                    return res.status(409).json({ message: 'Ya existe un cliente con ese correo electrónico' });
                }
                datos.correo_electronico = nuevoCorreo;
            }
            const antes = client.toJSON();
            await client.update(datos);
            // Lo que cambia el personal queda anotado (sin copiar teléfono, dirección ni correo); un cliente que edita su propia ficha no.
            const detalle = bitacora.diferencias('cliente', antes, client.toJSON());
            if (detalle && bitacora.esPersonal(req)) {
                await bitacora.anotar(models, req, { accion: 'cliente.editar', entidad_id: client.cliente_id, resumen: `Editó al cliente ${bitacora.nombreDe(client)}`, detalle });
            }
            res.json(client);
        } catch (error) { falla(res, 'Error al actualizar cliente', error); }
    });

    router.delete('/:id', async (req, res) => {
        try {
            const client = await Client.findByPk(req.params.id);
            if (!client) return res.status(404).json({ message: 'Cliente no encontrado' });
            const pedidos = await Order.count({ where: { cliente_id: client.cliente_id } });
            if (pedidos) {
                return res.status(409).json({ message: `No se puede eliminar: tiene ${pedidos} ${pedidos === 1 ? 'pedido' : 'pedidos'} en su historial.` });
            }
            if (await User.findOne({ where: porCorreo(client.correo_electronico) })) {
                return res.status(409).json({ message: 'No se puede eliminar: tiene una cuenta de usuario. Elimina primero la cuenta.' });
            }
            const antes = client.toJSON();
            await sequelize.transaction(async (transaction) => {
                await Cart.destroy({ where: { cliente_id: client.cliente_id }, transaction });
                await Wishlist.destroy({ where: { cliente_id: client.cliente_id }, transaction });
                await Direccion.destroy({ where: { cliente_id: client.cliente_id }, transaction });
                await client.destroy({ transaction });
                await bitacora.anotar(models, req, { accion: 'cliente.eliminar', entidad_id: antes.cliente_id, resumen: `Eliminó al cliente ${bitacora.nombreDe(antes)}` }, transaction);
            });
            res.json({ message: 'Cliente eliminado correctamente' });
        } catch (error) { falla(res, 'Error al eliminar cliente', error); }
    });

    return router;
};
