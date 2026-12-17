module.exports = (sequelize, DataTypes) => {
    const Order = sequelize.define('Order', {
        orden_id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true
        },
        cliente_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: 'Clientes',
                key: 'cliente_id'
            }
        },
        usuario_id: {
            type: DataTypes.INTEGER,
            allowNull: true,
            references: {
                model: 'Usuarios',
                key: 'usuario_id'
            }
        },
        codigo_orden: {
            type: DataTypes.STRING(20),
            allowNull: false,
            unique: true
        },
        fecha_orden: {
            type: DataTypes.DATE,
            defaultValue: DataTypes.NOW
        },
        fecha_entrega_estimada: {
            type: DataTypes.DATE,
            allowNull: true
        },
        fecha_entrega_real: {
            type: DataTypes.DATE,
            allowNull: true
        },
        subtotal: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: false
        },
        impuestos: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: false
        },
        descuento: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: true,
            defaultValue: 0
        },
        total: {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: false
        },
        estado: {
            type: DataTypes.ENUM('pendiente', 'confirmada', 'en proceso', 'enviada', 'entregada', 'cancelada'),
            defaultValue: 'pendiente',
            allowNull: false
        },
        vence_en: { type: DataTypes.DATE, allowNull: true },
        // Por dónde entró la venta (utils/canales.js). Vacío en los pedidos anteriores: no se sabe y no se inventa.
        canal: { type: DataTypes.STRING(20), allowNull: true },
        // Clave de un solo uso que manda el formulario: si el mismo envío llega dos veces, se devuelve el mismo pedido.
        // Su índice único se crea al arrancar (server.js), después de agregar la columna a las bases viejas.
        clave_unica: { type: DataTypes.STRING(64), allowNull: true },
        direccion_envio: {
            type: DataTypes.TEXT,
            allowNull: true
        },
        notas: {
            type: DataTypes.TEXT,
            allowNull: true
        }
    }, {
        tableName: 'Ordenes',
        timestamps: false
    });

    // Define associations
    Order.associate = (models) => {
        // One-to-Many relationship with OrderDetail
        Order.hasMany(models.OrderDetail, {
            foreignKey: 'orden_id',
            as: 'Detalles' // Alias used to include this relationship
        });

        // Association with Cliente model if needed
        Order.belongsTo(models.Cliente, {
            foreignKey: 'cliente_id',
            as: 'Cliente'
        });

        // Association with Usuario model if needed
        Order.belongsTo(models.Usuario, {
            foreignKey: 'usuario_id',
            as: 'Usuario'
        });
    };

    return Order;
};
