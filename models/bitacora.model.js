// models/bitacora.model.js: quién cambió qué y cuándo (prendas, categorías, pedidos, pagos, cuentas, clientes y reseñas).
// Sin llaves foráneas a propósito: la anotación debe sobrevivir a lo que anota (una prenda o una cuenta eliminada) y
// quien actuó queda por nombre aunque su cuenta ya no exista. Solo se agregan filas; ninguna ruta las modifica.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('Bitacora', {
        bitacora_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        usuario_id: { type: DataTypes.INTEGER, allowNull: true },
        usuario_nombre: { type: DataTypes.STRING(120), allowNull: true },
        // Por ejemplo "producto.editar": la entidad y lo que se hizo con ella.
        accion: { type: DataTypes.STRING(40), allowNull: false },
        entidad: { type: DataTypes.STRING(20), allowNull: false },
        entidad_id: { type: DataTypes.INTEGER, allowNull: true },
        // La frase tal como se leyó ese día ("Editó la prenda Vestido Rojo").
        resumen: { type: DataTypes.STRING(200), allowNull: false },
        // JSON con lo que cambió: { campo: { antes, despues } }. Nunca contraseñas ni datos de contacto de clientes.
        detalle: { type: DataTypes.TEXT, allowNull: true },
        fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'Bitacora',
        timestamps: false,
        indexes: [
            { name: 'bitacora_fecha', fields: ['fecha'] },
            { name: 'bitacora_entidad', fields: ['entidad', 'entidad_id'] },
            { name: 'bitacora_usuario', fields: ['usuario_id'] },
        ],
    });
};
