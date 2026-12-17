// models/consentimiento.model.js: prueba de que una persona aceptó las políticas de la tienda (quién, cuándo y cuál versión).
// Solo se agregan filas: la aceptación vigente es la más reciente. No guarda la IP ni el navegador, porque no hacen
// falta para probarla y serían más datos personales. Sin llaves foráneas a propósito: la prueba debe sobrevivir
// aunque se elimine la cuenta o la ficha.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define('Consentimiento', {
        consentimiento_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        // La cuenta y/o la ficha de cliente de quien aceptó. Un cliente de mostrador solo tiene ficha.
        usuario_id: { type: DataTypes.INTEGER, allowNull: true },
        cliente_id: { type: DataTypes.INTEGER, allowNull: true },
        // El correo con el que aceptó, tal como estaba ese día.
        correo: { type: DataTypes.STRING(100), allowNull: false },
        // Qué texto aceptó: "politicas" (políticas de uso y de privacidad) y la fecha de su última actualización.
        documento: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'politicas' },
        version: { type: DataTypes.STRING(20), allowNull: false },
        // registro (marcó la casilla al crear su cuenta) | mostrador (lo autorizó en persona y lo anotó el personal) | google
        origen: { type: DataTypes.STRING(15), allowNull: false },
        // Quien lo anotó cuando no fue la misma persona (el personal de mostrador).
        responsable: { type: DataTypes.STRING(120), allowNull: true },
        aceptado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'Consentimientos',
        timestamps: false,
        indexes: [
            { name: 'consentimientos_usuario', fields: ['usuario_id'] },
            { name: 'consentimientos_cliente', fields: ['cliente_id'] },
        ],
    });
};
