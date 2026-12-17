// models/variante.model.js: unidades disponibles de una prenda en cada talla.
// Una prenda sin tallas tiene una sola variante con la talla vacía ('').
module.exports = (sequelize, DataTypes) => {
    const Variante = sequelize.define('Variante', {
        variante_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        producto_id: { type: DataTypes.INTEGER, allowNull: false },
        talla: { type: DataTypes.STRING(10), allowNull: false, defaultValue: '' },
        stock: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, validate: { min: 0 } },
    }, {
        tableName: 'Variantes',
        timestamps: false,
        indexes: [{ unique: true, fields: ['producto_id', 'talla'] }],
    });
    return Variante;
};
