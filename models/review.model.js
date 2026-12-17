// models/review.model.js: opinión de un cliente sobre una prenda (una por cliente y prenda).
module.exports = (sequelize, DataTypes) => {
    const Review = sequelize.define('Review', {
        resena_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        producto_id: { type: DataTypes.INTEGER, allowNull: false },
        cliente_id: { type: DataTypes.INTEGER, allowNull: false },
        calificacion: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1, max: 5 } },
        comentario: { type: DataTypes.STRING(600), allowNull: true },
        fecha: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'Resenas',
        timestamps: false,
        indexes: [{ unique: true, fields: ['cliente_id', 'producto_id'] }],
    });
    return Review;
};
