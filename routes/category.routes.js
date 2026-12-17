// Categorías: una categoría con prendas no se puede borrar.
const express = require('express');
const router = express.Router();
const { anotar, diferencias } = require('../utils/bitacora');

module.exports = (models) => {
    const { Category, Product } = models;
    const { Op, where, fn, col } = require('sequelize');

    const textoLimpio = (valor, largo) => (typeof valor === 'string' ? valor.trim().slice(0, largo) : '');
    const falla = (res, mensaje, error) => {
        console.error(mensaje, error);
        return res.status(500).json({ message: mensaje });
    };
    const conRelaciones = [
        { model: Category, as: 'CategoriaPadre' },
        { model: Category, as: 'SubCategorias' }
    ];
    const nombreRepetido = async (nombre, exceptoId) => {
        const condiciones = [where(fn('lower', col('nombre_categoria')), nombre.toLowerCase())];
        if (exceptoId) condiciones.push({ categoria_id: { [Op.ne]: exceptoId } });
        return !!(await Category.findOne({ where: { [Op.and]: condiciones } }));
    };
    // El padre, si se indica, debe existir y no puede ser la propia categoría.
    const padreValido = async (padre, propia) => {
        if (padre === undefined || padre === null || padre === '') return { ok: true, valor: null };
        const id = Number(padre);
        if (!Number.isInteger(id) || id === propia || !(await Category.findByPk(id))) return { ok: false };
        return { ok: true, valor: id };
    };

    router.get('/', async (req, res) => {
        try {
            res.json(await Category.findAll({ include: conRelaciones }));
        } catch (error) { falla(res, 'Error al obtener categorías', error); }
    });

    router.get('/:id', async (req, res) => {
        try {
            const category = await Category.findByPk(req.params.id, { include: conRelaciones });
            if (!category) return res.status(404).json({ message: 'Categoría no encontrada' });
            res.json(category);
        } catch (error) { falla(res, 'Error al obtener categoría', error); }
    });

    router.post('/', async (req, res) => {
        try {
            const nombre = textoLimpio(req.body.nombre_categoria, 100);
            if (!nombre) return res.status(400).json({ message: 'Escribe el nombre de la categoría' });
            if (await nombreRepetido(nombre)) return res.status(409).json({ message: 'Ya existe una categoría con ese nombre' });
            const padre = await padreValido(req.body.categoria_padre_id);
            if (!padre.ok) return res.status(400).json({ message: 'La categoría padre no existe' });
            const category = await Category.create({
                nombre_categoria: nombre,
                descripcion: textoLimpio(req.body.descripcion, 500) || null,
                categoria_padre_id: padre.valor,
            });
            await anotar(models, req, { accion: 'categoria.crear', entidad_id: category.categoria_id, resumen: `Creó la categoría ${category.nombre_categoria}`, detalle: diferencias('categoria', null, category.toJSON()) });
            res.status(201).json(category);
        } catch (error) { falla(res, 'Error al crear categoría', error); }
    });

    router.put('/:id', async (req, res) => {
        try {
            const category = await Category.findByPk(req.params.id);
            if (!category) return res.status(404).json({ message: 'Categoría no encontrada' });
            const cambios = {};
            if (req.body.nombre_categoria !== undefined) {
                const nombre = textoLimpio(req.body.nombre_categoria, 100);
                if (!nombre) return res.status(400).json({ message: 'Escribe el nombre de la categoría' });
                if (await nombreRepetido(nombre, category.categoria_id)) return res.status(409).json({ message: 'Ya existe una categoría con ese nombre' });
                cambios.nombre_categoria = nombre;
            }
            if (req.body.descripcion !== undefined) cambios.descripcion = textoLimpio(req.body.descripcion, 500) || null;
            if (req.body.categoria_padre_id !== undefined) {
                const padre = await padreValido(req.body.categoria_padre_id, category.categoria_id);
                if (!padre.ok) return res.status(400).json({ message: 'La categoría padre no es válida' });
                cambios.categoria_padre_id = padre.valor;
            }
            if (['activo', 'inactivo'].includes(req.body.estado)) cambios.estado = req.body.estado;
            const antes = category.toJSON();
            await category.update(cambios);
            const detalle = diferencias('categoria', antes, category.toJSON());
            if (detalle) await anotar(models, req, { accion: 'categoria.editar', entidad_id: category.categoria_id, resumen: `Editó la categoría ${category.nombre_categoria}`, detalle });
            res.json(category);
        } catch (error) { falla(res, 'Error al actualizar categoría', error); }
    });

    router.delete('/:id', async (req, res) => {
        try {
            const category = await Category.findByPk(req.params.id);
            if (!category) return res.status(404).json({ message: 'Categoría no encontrada' });
            const prendas = await Product.count({ where: { categoria_id: category.categoria_id } });
            if (prendas) {
                return res.status(409).json({ message: `No se puede eliminar: tiene ${prendas} ${prendas === 1 ? 'prenda' : 'prendas'}. Cámbialas de categoría primero.` });
            }
            const hijas = await Category.count({ where: { categoria_padre_id: category.categoria_id } });
            if (hijas) return res.status(409).json({ message: 'No se puede eliminar: tiene subcategorías.' });
            const antes = category.toJSON();
            await category.destroy();
            await anotar(models, req, { accion: 'categoria.eliminar', entidad_id: antes.categoria_id, resumen: `Eliminó la categoría ${antes.nombre_categoria}`, detalle: diferencias('categoria', antes, null) });
            res.json({ message: 'Categoría eliminada correctamente' });
        } catch (error) { falla(res, 'Error al eliminar categoría', error); }
    });

    router.get('/:id/subcategorias', async (req, res) => {
        try {
            res.json(await Category.findAll({ where: { categoria_padre_id: req.params.id } }));
        } catch (error) { falla(res, 'Error al obtener subcategorías', error); }
    });

    return router;
};
