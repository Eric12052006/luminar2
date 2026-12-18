// models/fotoProducto.model.js: las fotos de una prenda, cada una con el color al que corresponde (o sin color, para todos).
// La primera foto (la de menor "orden") es la principal y se copia en Productos.imagenes para las listas de la tienda.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('FotoProducto', {
        foto_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        producto_id: { type: DataTypes.INTEGER, allowNull: false },
        // Ruta con la que se pide la foto: /imagenes/12 (guardada en la base) o una imagen fija de /images.
        ruta: { type: DataTypes.STRING(255), allowNull: false },
        // Uno de los colores de la prenda; vacío = se ve con cualquier color.
        color: { type: DataTypes.STRING(50), allowNull: true },
        orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    }, {
        tableName: 'FotosProducto',
        timestamps: false,
        indexes: [{ fields: ['producto_id'] }],
    });
};
