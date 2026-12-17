// models/codigoRecuperacion.model.js: código para cambiar la contraseña. Se guarda cifrado (nunca en claro),
// con su vencimiento y los intentos fallidos, para que un reinicio del servidor no los borre.
module.exports = (sequelize, DataTypes) => sequelize.define('CodigoRecuperacion', {
    correo: { type: DataTypes.STRING(150), primaryKey: true },
    codigo_hash: { type: DataTypes.STRING(64), allowNull: false },
    vence: { type: DataTypes.DATE, allowNull: false },
    intentos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, { tableName: 'CodigosRecuperacion', timestamps: false });
