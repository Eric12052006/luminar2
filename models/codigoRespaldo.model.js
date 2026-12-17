// Códigos de respaldo de la verificación en dos pasos: 10 por cuenta, de un solo uso, para quien pierde el celular.
// Solo se guarda su huella (bcrypt); el código en claro se muestra una única vez al generarlo.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('CodigoRespaldo', {
        codigo_id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true
        },
        usuario_id: {
            type: DataTypes.INTEGER,
            allowNull: false
        },
        codigo_hash: {
            type: DataTypes.STRING(60),
            allowNull: false
        },
        usado_en: {
            type: DataTypes.DATE,
            allowNull: true
        },
        creado_en: {
            type: DataTypes.DATE,
            allowNull: false,
            defaultValue: DataTypes.NOW
        }
    }, {
        tableName: 'CodigosRespaldo',
        timestamps: false,
        indexes: [{ name: 'codigos_respaldo_usuario', fields: ['usuario_id'] }]
    });
};
