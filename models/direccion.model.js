// models/direccion.model.js: una dirección de envío que un cliente guarda para elegirla al comprar (hasta 10, una principal).
// El pedido no apunta a esta tabla: copia el texto de la dirección, así el historial no cambia si ella se edita o se borra.
const { LIMITES } = require('../utils/direcciones');

module.exports = (sequelize, DataTypes) => {
    return sequelize.define('Direccion', {
        direccion_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        cliente_id: { type: DataTypes.INTEGER, allowNull: false },
        // Cómo la llama la persona: Casa, Trabajo…
        etiqueta: { type: DataTypes.STRING(LIMITES.etiqueta), allowNull: false },
        // Quién recibe el pedido y a qué teléfono se le avisa.
        destinatario: { type: DataTypes.STRING(LIMITES.destinatario), allowNull: false },
        telefono: { type: DataTypes.STRING(LIMITES.telefono), allowNull: false },
        direccion: { type: DataTypes.STRING(LIMITES.direccion), allowNull: false },
        complemento: { type: DataTypes.STRING(LIMITES.complemento), allowNull: true },
        ciudad: { type: DataTypes.STRING(LIMITES.ciudad), allowNull: false },
        departamento: { type: DataTypes.STRING(LIMITES.departamento), allowNull: true },
        codigo_postal: { type: DataTypes.STRING(LIMITES.codigo_postal), allowNull: true },
        indicaciones: { type: DataTypes.STRING(LIMITES.indicaciones), allowNull: true },
        // La que aparece elegida al finalizar la compra. Si el cliente tiene direcciones, siempre hay exactamente una.
        es_principal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        creado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'Direcciones',
        timestamps: false,
        indexes: [{ name: 'direcciones_cliente', fields: ['cliente_id'] }],
    });
};
