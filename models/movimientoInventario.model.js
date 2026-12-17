// models/movimientoInventario.model.js: cada entrada o salida de unidades de una prenda (por talla).
// No tiene llaves foráneas a propósito: los movimientos se conservan aunque la prenda, el pedido o la cuenta ya no existan;
// por eso guardan el nombre de la prenda y de quien lo hizo.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('MovimientoInventario', {
        movimiento_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        producto_id: { type: DataTypes.INTEGER, allowNull: false },
        producto_nombre: { type: DataTypes.STRING(100), allowNull: true },
        // Vacía para las prendas de talla única.
        talla: { type: DataTypes.STRING(10), allowNull: false, defaultValue: '' },
        // Positiva si entran unidades, negativa si salen.
        cantidad: { type: DataTypes.INTEGER, allowNull: false },
        // Unidades que quedan de esa talla después del movimiento.
        stock_resultante: { type: DataTypes.INTEGER, allowNull: false },
        // inicial | venta | devolucion | ajuste | baja
        tipo: { type: DataTypes.STRING(15), allowNull: false },
        motivo: { type: DataTypes.STRING(100), allowNull: true },
        orden_id: { type: DataTypes.INTEGER, allowNull: true },
        usuario_id: { type: DataTypes.INTEGER, allowNull: true },
        responsable: { type: DataTypes.STRING(120), allowNull: true },
        fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'MovimientosInventario',
        timestamps: false,
        indexes: [
            { name: 'movimientos_producto_fecha', fields: ['producto_id', 'fecha'] },
            { name: 'movimientos_fecha', fields: ['fecha'] },
        ],
    });
};
