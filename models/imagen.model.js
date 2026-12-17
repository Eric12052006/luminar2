// models/imagen.model.js: fotos de prendas y de perfil. Se guardan en la base (no como archivos del servidor)
// para que sobrevivan a un reinicio o a un cambio de servidor.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('Imagen', {
        imagen_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        mime: { type: DataTypes.STRING(30), allowNull: false },
        // Huella SHA-256 de la foto: sirve de ETag para que el navegador no la descargue otra vez.
        hash: { type: DataTypes.STRING(64), allowNull: false },
        bytes: { type: DataTypes.INTEGER, allowNull: false },
        datos: { type: DataTypes.BLOB('long'), allowNull: false },
        creada: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'Imagenes',
        timestamps: false,
    });
};
