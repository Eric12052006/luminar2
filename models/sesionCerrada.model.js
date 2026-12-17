// models/sesionCerrada.model.js: sesiones que el usuario cerró. Se guardan hasta que su token habría vencido,
// para que una copia de la cookie no vuelva a servir ni siquiera después de reiniciar el servidor.
module.exports = (sequelize, DataTypes) => sequelize.define('SesionCerrada', {
    jti: { type: DataTypes.STRING(64), primaryKey: true },
    vence: { type: DataTypes.DATE, allowNull: false },
}, { tableName: 'SesionesCerradas', timestamps: false });
