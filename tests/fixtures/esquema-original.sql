-- Esquema ORIGINAL de la tienda (el de la base de producción antes de las migraciones versionadas).
-- Se generó creando las tablas con los modelos del último commit original (ee21938, 2024-11-28) y se le añadieron
-- unas filas inventadas. Las pruebas lo usan para comprobar que una base vieja se actualiza sola al arrancar.
-- Las cuentas de este archivo usan la contraseña de prueba "Clave-12345".

CREATE TABLE `Carrito` (`carrito_id` INTEGER PRIMARY KEY AUTOINCREMENT, `cliente_id` INTEGER NOT NULL REFERENCES `Clientes` (`cliente_id`) ON DELETE CASCADE ON UPDATE CASCADE, `producto_id` INTEGER NOT NULL REFERENCES `Productos` (`producto_id`) ON DELETE CASCADE ON UPDATE CASCADE, `talla` VARCHAR(50), `color` VARCHAR(50), `cantidad` INTEGER NOT NULL, `fecha_agregado` DATETIME, `fecha_modificacion` DATETIME DEFAULT NULL);

CREATE TABLE `Categorias` (`categoria_id` INTEGER PRIMARY KEY AUTOINCREMENT, `nombre_categoria` VARCHAR(100) NOT NULL, `categoria_padre_id` INTEGER REFERENCES `Categorias` (`categoria_id`) ON DELETE SET NULL ON UPDATE CASCADE, `descripcion` TEXT, `imagen` VARCHAR(255), `estado` TEXT DEFAULT 'activo');

CREATE TABLE `Clientes` (`cliente_id` INTEGER PRIMARY KEY AUTOINCREMENT, `nombre` VARCHAR(100) NOT NULL, `apellido` VARCHAR(100) NOT NULL, `correo_electronico` VARCHAR(100) NOT NULL UNIQUE, `telefono` VARCHAR(15), `direccion` TEXT, `ciudad` VARCHAR(100), `codigo_postal` VARCHAR(10), `fecha_registro` DATETIME, `fecha_nacimiento` DATETIME, `genero` TEXT, `preferencias` JSON, `ultima_compra` DATETIME);

CREATE TABLE `Lista_Deseos` (`wishlist_id` INTEGER PRIMARY KEY AUTOINCREMENT, `cliente_id` INTEGER NOT NULL REFERENCES `Clientes` (`cliente_id`) ON DELETE CASCADE ON UPDATE CASCADE, `producto_id` INTEGER NOT NULL REFERENCES `Productos` (`producto_id`) ON DELETE CASCADE ON UPDATE CASCADE, `talla` VARCHAR(50), `color` VARCHAR(50), `fecha_agregado` DATETIME, `notificar_disponibilidad` TINYINT(1) DEFAULT 0);

CREATE TABLE `Ordenes` (`orden_id` INTEGER PRIMARY KEY AUTOINCREMENT, `cliente_id` INTEGER NOT NULL REFERENCES `Clientes` (`cliente_id`) ON DELETE CASCADE ON UPDATE CASCADE, `usuario_id` INTEGER REFERENCES `Usuarios` (`usuario_id`) ON DELETE SET NULL ON UPDATE CASCADE, `codigo_orden` VARCHAR(20) NOT NULL UNIQUE, `fecha_orden` DATETIME, `fecha_entrega_estimada` DATETIME, `fecha_entrega_real` DATETIME, `subtotal` DECIMAL(10,2) NOT NULL, `impuestos` DECIMAL(10,2) NOT NULL, `descuento` DECIMAL(10,2) DEFAULT 0, `total` DECIMAL(10,2) NOT NULL, `estado` TEXT NOT NULL DEFAULT 'pendiente', `direccion_envio` TEXT, `notas` TEXT);

CREATE TABLE `Order_Details` (`detalle_id` INTEGER PRIMARY KEY AUTOINCREMENT, `orden_id` INTEGER NOT NULL REFERENCES `Ordenes` (`orden_id`) ON DELETE CASCADE ON UPDATE CASCADE, `producto_id` INTEGER NOT NULL REFERENCES `Productos` (`producto_id`) ON DELETE CASCADE ON UPDATE CASCADE, `cantidad` INTEGER NOT NULL, `precio_unitario` DECIMAL(10,2) NOT NULL, `total` DECIMAL(10,2) NOT NULL DEFAULT 0);

CREATE TABLE `Pagos` (`pago_id` INTEGER PRIMARY KEY AUTOINCREMENT, `orden_id` INTEGER NOT NULL REFERENCES `Ordenes` (`orden_id`) ON DELETE CASCADE ON UPDATE CASCADE, `codigo_pago` VARCHAR(50) UNIQUE, `fecha_pago` DATETIME, `monto` DECIMAL(10,2), `metodo_pago` VARCHAR(50), `estado_pago` TEXT DEFAULT 'pendiente', `referencia_transaccion` VARCHAR(100));

CREATE TABLE `Productos` (`producto_id` INTEGER PRIMARY KEY AUTOINCREMENT, `nombre_producto` VARCHAR(100) NOT NULL, `descripcion` TEXT, `talla` VARCHAR(10), `color` VARCHAR(50), `precio` DECIMAL(10,2) NOT NULL, `cantidad_stock` INTEGER, `categoria_id` INTEGER NOT NULL REFERENCES `Categorias` (`categoria_id`) ON DELETE CASCADE ON UPDATE CASCADE, `imagenes` VARCHAR(100), `especificaciones` VARCHAR(100), `estado` TEXT DEFAULT 'activo', `fecha_creacion` DATETIME, `fecha_modificacion` DATETIME);

CREATE TABLE `Roles` (`rol_id` INTEGER PRIMARY KEY AUTOINCREMENT, `nombre_rol` VARCHAR(50) NOT NULL, `descripcion` TEXT, `permisos` JSON);

CREATE TABLE `Seguimiento_Ordenes` (`seguimiento_id` INTEGER PRIMARY KEY AUTOINCREMENT, `orden_id` INTEGER NOT NULL REFERENCES `Ordenes` (`orden_id`) ON DELETE CASCADE ON UPDATE CASCADE, `estado` VARCHAR(50) NOT NULL, `descripcion` TEXT, `fecha_actualizacion` DATETIME NOT NULL, `usuario_id` INTEGER NOT NULL REFERENCES `Usuarios` (`usuario_id`) ON DELETE CASCADE ON UPDATE CASCADE);

CREATE TABLE `Usuarios` (`usuario_id` INTEGER PRIMARY KEY AUTOINCREMENT, `nombre` VARCHAR(100) NOT NULL, `apellido` VARCHAR(100) NOT NULL, `correo_electronico` VARCHAR(100) NOT NULL, `contrasena` VARCHAR(255) NOT NULL, `rol_id` INTEGER NOT NULL DEFAULT 1 REFERENCES `Roles` (`rol_id`) ON DELETE CASCADE ON UPDATE CASCADE, `fecha_registro` DATETIME, `ultimo_acceso` DATETIME, `estado` TEXT DEFAULT 'activo', `imagen_perfil` VARCHAR(255), UNIQUE (`correo_electronico`));

CREATE UNIQUE INDEX `carrito_cliente_id_producto_id_talla_color` ON `Carrito` (`cliente_id`, `producto_id`, `talla`, `color`);

CREATE UNIQUE INDEX `idx_correo_electronico` ON `Usuarios` (`correo_electronico`);

CREATE UNIQUE INDEX `idx_nombre_producto_categoria` ON `Productos` (`nombre_producto`, `categoria_id`);

CREATE UNIQUE INDEX `lista__deseos_cliente_id_producto_id_talla_color` ON `Lista_Deseos` (`cliente_id`, `producto_id`, `talla`, `color`);

INSERT INTO Roles (rol_id, nombre_rol, descripcion) VALUES (1, 'Cliente', 'Compra en la tienda'), (2, 'Vendedor', 'Atiende ventas'), (3, 'Administrador', 'Gestiona todo');
INSERT INTO Usuarios (usuario_id, nombre, apellido, correo_electronico, contrasena, rol_id, fecha_registro, estado) VALUES
  (1, 'Ana', 'Administradora', 'admin@viejo.test', '$2a$10$UPlZQi5K/wmSbZX0xriTIewN2TVNB0pmlIRGJlwUTZ.fLO8nzf7LW', 3, '2024-11-01 10:00:00.000 +00:00', 'activo'),
  (2, 'Carla', 'Cliente', 'cliente@viejo.test', '$2a$10$UPlZQi5K/wmSbZX0xriTIewN2TVNB0pmlIRGJlwUTZ.fLO8nzf7LW', 1, '2024-11-02 10:00:00.000 +00:00', 'activo');
INSERT INTO Clientes (cliente_id, nombre, apellido, correo_electronico, telefono, direccion, fecha_registro) VALUES
  (1, 'Carla', 'Cliente', 'cliente@viejo.test', '3001234567', 'Calle 1 # 2-3, Bogotá', '2024-11-02 10:00:00.000 +00:00');
INSERT INTO Categorias (categoria_id, nombre_categoria, estado) VALUES (1, 'Vestidos', 'activo'), (2, 'Blusas', 'activo');
INSERT INTO Productos (producto_id, nombre_producto, descripcion, talla, color, precio, cantidad_stock, categoria_id, imagenes, estado, fecha_creacion) VALUES
  (1, 'Vestido Original', 'Con tres tallas', 'S,M,L', 'Rojo', 100000, 9, 1, '/images/demo-vestido-aurora.svg', 'activo', '2024-11-03 10:00:00.000 +00:00'),
  (2, 'Blusa Sin Talla', 'Sin lista de tallas', NULL, 'Blanco', 50000, 4, 2, '/images/demo-blusa-marfil.svg', 'activo', '2024-11-03 10:00:00.000 +00:00'),
  (3, 'Blusa Agotada', NULL, 'M', 'Negro', 60000, 0, 2, NULL, 'agotado', '2024-11-03 10:00:00.000 +00:00');
INSERT INTO Ordenes (orden_id, cliente_id, usuario_id, codigo_orden, fecha_orden, subtotal, impuestos, descuento, total, estado, direccion_envio) VALUES
  (1, 1, NULL, 'ORD-VIEJA-0001', '2024-11-10 15:30:00.000 +00:00', 150000, 0, 0, 150000, 'entregada', 'Calle 1 # 2-3, Bogotá'),
  (2, 1, NULL, 'ORD-VIEJA-0002', '2024-11-20 09:15:00.000 +00:00', 100000, 0, 0, 100000, 'pendiente', 'Calle 1 # 2-3, Bogotá');
INSERT INTO Order_Details (detalle_id, orden_id, producto_id, cantidad, precio_unitario, total) VALUES
  (1, 1, 1, 1, 100000, 100000), (2, 1, 2, 1, 50000, 50000), (3, 2, 1, 1, 100000, 100000);
INSERT INTO Pagos (pago_id, orden_id, codigo_pago, fecha_pago, monto, metodo_pago, estado_pago) VALUES
  (1, 1, 'PAGO-VIEJO-0001', '2024-11-10 15:35:00.000 +00:00', 150000, 'Efectivo', 'completado');
