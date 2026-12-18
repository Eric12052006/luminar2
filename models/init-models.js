// models/init-models.js
const { Sequelize, DataTypes } = require('sequelize');

const RoleModel = require('./role.model');
const UserModel = require('./user.model');
const ClientModel = require('./client.model');
const CategoryModel = require('./category.model');
const ProductModel = require('./product.model');
const OrderModel = require('./order.model');
const OrderDetailModel = require('./orderDetail.model');
const PaymentModel = require('./payment.model');
const CartModel = require('./cart.model');
const WishlistModel = require('./wishlist.model');
const HistorialPedidoModel = require('./historialPedido.model');
const ReviewModel = require('./review.model');
const VarianteModel = require('./variante.model');
const SesionCerradaModel = require('./sesionCerrada.model');
const CodigoRecuperacionModel = require('./codigoRecuperacion.model');
const ImagenModel = require('./imagen.model');
const MovimientoInventarioModel = require('./movimientoInventario.model');
const ConsentimientoModel = require('./consentimiento.model');
const BitacoraModel = require('./bitacora.model');
const CodigoRespaldoModel = require('./codigoRespaldo.model');
const DireccionModel = require('./direccion.model');
const FotoProductoModel = require('./fotoProducto.model');

function initModels(sequelize) {
    const Role = RoleModel(sequelize, DataTypes);
    const User = UserModel(sequelize, DataTypes);
    const Client = ClientModel(sequelize, DataTypes);
    const Category = CategoryModel(sequelize, DataTypes);
    const Product = ProductModel(sequelize, DataTypes);
    const Order = OrderModel(sequelize, DataTypes);
    const OrderDetail = OrderDetailModel(sequelize, DataTypes);
    const Payment = PaymentModel(sequelize, DataTypes);
    const Cart = CartModel(sequelize, DataTypes);
    const Wishlist = WishlistModel(sequelize, DataTypes);
    const HistorialPedido = HistorialPedidoModel(sequelize, DataTypes);
    const Review = ReviewModel(sequelize, DataTypes);
    const Variante = VarianteModel(sequelize, DataTypes);
    const SesionCerrada = SesionCerradaModel(sequelize, DataTypes);
    const CodigoRecuperacion = CodigoRecuperacionModel(sequelize, DataTypes);
    const Imagen = ImagenModel(sequelize, DataTypes);
    const MovimientoInventario = MovimientoInventarioModel(sequelize, DataTypes);
    const Consentimiento = ConsentimientoModel(sequelize, DataTypes);
    const Bitacora = BitacoraModel(sequelize, DataTypes);
    const CodigoRespaldo = CodigoRespaldoModel(sequelize, DataTypes);
    const Direccion = DireccionModel(sequelize, DataTypes);
    const FotoProducto = FotoProductoModel(sequelize, DataTypes);

    // Definir las relaciones aquí
    Role.hasMany(User, { foreignKey: 'rol_id' });
    User.belongsTo(Role, { foreignKey: 'rol_id' });

    Client.hasMany(Order, { foreignKey: 'cliente_id' });
    Order.belongsTo(Client, { foreignKey: 'cliente_id' });

    User.hasMany(Order, { foreignKey: 'usuario_id', as: 'OrdenesGestionadas' });
    Order.belongsTo(User, { foreignKey: 'usuario_id', as: 'Usuario' });

    Category.hasMany(Product, { foreignKey: 'categoria_id' });
    Product.belongsTo(Category, { foreignKey: 'categoria_id', as: 'Categoria' });

    Category.belongsTo(Category, { as: 'CategoriaPadre', foreignKey: 'categoria_padre_id' });
    Category.hasMany(Category, { as: 'SubCategorias', foreignKey: 'categoria_padre_id' });

    Client.hasMany(Cart, { foreignKey: 'cliente_id', as: 'Carritos' });
    Cart.belongsTo(Client, { foreignKey: 'cliente_id', as: 'Cliente' });

    Product.hasMany(Cart, { foreignKey: 'producto_id', as: 'Carritos' });
    Cart.belongsTo(Product, { foreignKey: 'producto_id', as: 'Producto' });

    Client.hasMany(Review, { foreignKey: 'cliente_id', as: 'Resenas' });
    Review.belongsTo(Client, { foreignKey: 'cliente_id', as: 'Cliente' });
    Product.hasMany(Review, { foreignKey: 'producto_id', as: 'Resenas' });
    Review.belongsTo(Product, { foreignKey: 'producto_id', as: 'Producto' });

    Client.hasMany(Wishlist, { foreignKey: 'cliente_id', as: 'Wishlists' });
    Wishlist.belongsTo(Client, { foreignKey: 'cliente_id', as: 'Cliente' });

    Product.hasMany(Wishlist, { foreignKey: 'producto_id', as: 'Wishlists' });
    Wishlist.belongsTo(Product, { foreignKey: 'producto_id', as: 'Producto' });

    Order.hasMany(OrderDetail, { foreignKey: 'orden_id', as: 'Detalles' });
    OrderDetail.belongsTo(Order, { foreignKey: 'orden_id', as: 'Orden' });

    Product.hasMany(OrderDetail, { foreignKey: 'producto_id', as: 'Detalles' });
    OrderDetail.belongsTo(Product, { foreignKey: 'producto_id', as: 'Producto' });

    Order.hasMany(Payment, { foreignKey: 'orden_id', as: 'Pagos' });
    Payment.belongsTo(Order, { foreignKey: 'orden_id', as: 'Orden' });

    // Las direcciones guardadas se van con la ficha del cliente.
    Client.hasMany(Direccion, { foreignKey: 'cliente_id', as: 'Direcciones', onDelete: 'CASCADE' });
    Direccion.belongsTo(Client, { foreignKey: 'cliente_id', as: 'Cliente' });

    Product.hasMany(FotoProducto, { foreignKey: 'producto_id', as: 'Fotos' });
    FotoProducto.belongsTo(Product, { foreignKey: 'producto_id', as: 'Producto' });

    Product.hasMany(Variante, { foreignKey: 'producto_id', as: 'Variantes' });
    Variante.belongsTo(Product, { foreignKey: 'producto_id', as: 'Producto' });

    return {
        Role,
        User,
        Client,
        Category,
        Product,
        Order,
        OrderDetail,
        Payment,
        Cart,
        Wishlist,
        HistorialPedido,
        Review,
        Variante,
        SesionCerrada,
        CodigoRecuperacion,
        Imagen,
        MovimientoInventario,
        Consentimiento,
        Bitacora,
        CodigoRespaldo,
        Direccion,
        FotoProducto,
    };
}

module.exports = initModels;
