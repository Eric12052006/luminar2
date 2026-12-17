// models/historialPedido.model.js: línea de tiempo de cada pedido (quién hizo qué y cuándo).
// No tiene llaves foráneas a propósito: el historial no debe impedir eliminar una cuenta, y quien lo hizo queda
// anotado por nombre (responsable) aunque la cuenta ya no exista.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('HistorialPedido', {
        historial_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        orden_id: { type: DataTypes.INTEGER, allowNull: false },
        // creado | estado | edicion | pago
        tipo: { type: DataTypes.STRING(20), allowNull: false },
        // Estado del pedido después del evento.
        estado: { type: DataTypes.STRING(30), allowNull: true },
        estado_anterior: { type: DataTypes.STRING(30), allowNull: true },
        // cliente | personal | sistema
        origen: { type: DataTypes.STRING(10), allowNull: false },
        usuario_id: { type: DataTypes.INTEGER, allowNull: true },
        responsable: { type: DataTypes.STRING(120), allowNull: true },
        // El título del evento, tal como se leyó cuando ocurrió, y un detalle opcional.
        mensaje: { type: DataTypes.STRING(200), allowNull: false },
        detalle: { type: DataTypes.STRING(300), allowNull: true },
        fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'HistorialPedidos',
        timestamps: false,
        indexes: [{ name: 'historial_pedidos_orden', fields: ['orden_id', 'fecha'] }],
    });
};
