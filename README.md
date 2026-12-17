# Sistema de Información para la Gestión de Ventas e Inventarios en Luminar - Local de Ropa Femenina

**Elaborado Por:**
- Eric Sebastián Gonzales
- Paula Andrea Ortiz

**Información General:**
- 2902093
- Centro de Gestión de Mercados, Logística y Tecnologías de la Información
- 30 de Septiembre, 2024
- Bogotá D.C.

## Nombre del Proyecto: Sistema de Información para la Gestión de Ventas e Inventarios en Luminar - Local de Ropa Femenina

### Descripción General
El proyecto tiene como objetivo la implementación de un sistema de gestión integral que permita a Luminar, un reconocido local de ropa femenina, optimizar sus procesos de inventario y ventas. Luminar se destaca por ofrecer prendas de alta calidad y estilo único, pero para mantener su competitividad y satisfacer las crecientes expectativas de sus clientes, es fundamental integrar un sistema digitalizado que mejore la eficiencia operativa. La solución propuesta incluirá herramientas avanzadas para el control de inventario en tiempo real, gestión de pedidos, y la creación de un sistema de ventas en línea. Esto no solo aumentará la eficiencia interna, sino que también permitirá a Luminar diversificar sus canales de venta, ampliando así su alcance en el mercado y mejorando su posición frente a la competencia.

## Características del Proyecto
- **Gestión de Inventario**: Registro de productos, control de existencias, actualización en tiempo real y notificación sobre bajas en inventario.
- **Gestión de Ventas**: Registro de ventas con validación de productos, gestión de pagos y reportes de ventas.
- **Canal de Ventas en Línea**: Plataforma eCommerce para que los clientes puedan realizar compras en línea de manera conveniente.
- **Registro y Login de Usuarios**: Registro de clientes y empleados con validación y hasheo seguro de contraseñas utilizando **bcryptjs**.
- **Análisis de Datos**: Herramientas para la recopilación y análisis de datos de ventas que faciliten la toma de decisiones.

## Tecnologías Utilizadas
- **Node.js**: Entorno de ejecución para JavaScript del lado del servidor.
- **Express**: Framework web para Node.js.
- **MySQL**: Base de datos relacional para almacenar información de los productos, ventas y usuarios.
- **Sequelize**: ORM para facilitar las operaciones en la base de datos.
- **bcryptjs**: Librería para hashear contraseñas y asegurar la seguridad de la información de los usuarios.
- **dotenv**: Para la gestión de variables de entorno.
- **HTML, CSS, JavaScript**: Tecnologías para el diseño del front-end y la interfaz del sistema.

## Instalación
Sigue los pasos a continuación para configurar el proyecto localmente:

1. **Clonar el repositorio**:
   ```bash
   git clone https://github.com/MiPapaSeLlamaEdgar/Luminar
   cd luminar-gestion-ventas-inventarios

### Dependencias
- "npm install express sequelize mysql2 dotenv cors helmet express-session body-parser cookie-parser express-rate-limit express-validator compression bcryptjs jsonwebtoken multer sharp uuid moment morgan winston debug sweetalert2 nodemailer connect-flash && npm install --save-dev nodemon react-router-dom"

**Si quieres usar nodemon para facilitar el desarrollo, instala también:**
- "npm install --save-dev nodemon"

### Configurar las variables de entorno:
**Crea un archivo .env en la raíz del proyecto y agrega la configuración de tu base de datos:**
- DB_HOST=127.0.0.1
- DB_USER=root
- DB_PASSWORD=
- DB_NAME=luminar
- JWT_SECRET=una clave larga y aleatoria de al menos 32 caracteres (por ejemplo: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
- PORT=5000


## Cómo ejecutarlo
1. `npm install`
2. Copia `.env.example` a `.env` y completa los valores (la base MySQL o `DB_DIALECT=sqlite` para probar en local).
3. `npm start` (o `npm run dev` con recarga automática). El servidor crea las tablas y los tres niveles de acceso al arrancar (y agrega la columna de permisos si falta).
4. Opcional, datos de prueba: define `ADMIN_EMAIL` y `ADMIN_PASSWORD` en `.env` y ejecuta `npm run seed`. Carga categorías, 16 prendas con imagen, clientes y pedidos de ejemplo, y crea el administrador.

## Acceso y permisos
Cada cuenta tiene uno de tres niveles de acceso, y al personal del panel se le asignan permisos uno por uno desde **Usuarios → Permisos** (solo el administrador):

| Acceso | id | Puede |
|---|---|---|
| Solo tienda | 1 | Comprar, ver sus pedidos, lista de deseos y perfil |
| Panel con permisos | 2 | Entrar al panel y usar solo lo que se le asigne |
| Administrador | 3 | Todo, incluida la gestión de usuarios y sus permisos |

Permisos del panel: ver ventas y pagos, registrar ventas, cambiar o cancelar ventas, ver inventario, editar prendas y categorías, ver clientes, editar clientes y ver reportes. Editar siempre incluye ver. Una cuenta del panel sin permisos guardados recibe los que tenía un vendedor (todo menos reportes). No existe una pantalla de roles: la tabla `Roles` solo guarda los tres niveles.

Todos usan el mismo panel (`/panel`, un solo diseño en `public/css/panel.css` y `public/js/shell.js`); el menú, los botones y la API cambian según los permisos. Quien tenga acceso al panel puede abrir la tienda como "vista de cliente" (solo lectura: no compra, las ventas se registran en "Nueva venta").

La sesión va en una cookie `httpOnly`. El servidor verifica el permiso en cada ruta de `/api` y en cada pantalla; los precios, totales y el stock los calcula el servidor.

## Seguridad
- Nunca subas `.env` al repositorio. Si una clave llegó a estar publicada, cámbiala.
- En producción `JWT_SECRET` debe tener al menos 32 caracteres.
- **Sesiones cerradas y códigos de recuperación** se guardan en la base de datos (tablas `SesionesCerradas` y `CodigosRecuperacion`; el código va cifrado), así que un reinicio del servidor no los pierde. Con un `JWT_SECRET` fijo, una cookie copiada de una sesión cerrada no vuelve a servir.
- **Límite de peticiones a la API** por IP: 300 por minuto en total y 60 por minuto para guardar cambios; crear cuentas, 20 por hora; el ingreso y la recuperación tienen límites propios más estrictos. Se cambian con `LIMITE_PETICIONES` y `LIMITE_ESCRITURAS`. Los contadores viven en memoria y se reinician con el servidor.
- **Detrás de un proxy** (Railway, Render…) pon `TRUST_PROXY=1`; sin eso todos los visitantes parecen tener la misma IP. No lo actives si el servidor recibe a los visitantes directamente: cualquiera podría inventar su IP y saltarse los límites.
- Los límites y las sesiones cerradas viven en la memoria y la base de **un solo servidor**. Si algún día corres varias copias de la tienda a la vez, hay que moverlos a un almacén compartido (por ejemplo Redis).

## Stock por talla
Cada prenda lleva las unidades de **cada talla** (tabla `Variantes`); el total de la prenda (`cantidad_stock`) es siempre la suma. El carrito, la lista de deseos, el pedido y "Nueva venta" comprueban la talla elegida y los pedidos descuentan (y al cancelarse devuelven) de esa talla. En **Productos** el formulario y "Ajustar stock" tienen una fila por talla; una prenda sin tallas usa una sola fila sin nombre ("talla única").
- En la API: `stock_tallas` es un objeto `{ "S": 2, "M": 0 }`. Cambiar solo `cantidad_stock` funciona únicamente en prendas de una sola talla.
- Al arrancar, las prendas que ya existían reciben sus tallas repartiendo el stock **en partes iguales** entre las tallas de su lista (el aviso sale en el registro del servidor). Revisa ese reparto en Productos y corrígelo con las unidades reales.
- La lista de tallas admite ahora 40 caracteres (antes 10). En MySQL el servidor ensancha la columna al arrancar; esa parte no se probó en MySQL.

## Pedidos sin pagar
Un pedido que hace un cliente aparta el stock solo por un plazo (`PLAZO_PAGO_HORAS`, 48 por defecto; `0` lo apaga). Pasado el plazo, si no hay un pago **completado**, el pedido se cancela solo, las prendas vuelven a su talla, el pago "Por confirmar" que dejó el carrito pasa a fallido y el cliente recibe un correo. El personal que confirma el pedido (o cambia su estado) lo libera del plazo. Los pedidos de mostrador no vencen, y los que ya existían antes de esta función tampoco. El servidor lo revisa al arrancar y cada 10 minutos.

## Correo
- **Confirmar el correo** al registrarse: `VERIFICAR_CORREO=si` (por defecto activo en producción y apagado en local). Quien se registra solo recibe un enlace (vale 48 horas, se guarda cifrado) y no puede ingresar hasta abrirlo; puede pedir otro en `/verificar-correo`. Las cuentas que ya existían y las que crea el personal quedan confirmadas.
- **Correos de pedidos**: el cliente recibe uno al hacer el pedido y cada vez que el personal cambia su estado (confirmado, enviado, entregado, cancelado) o el pedido vence. Con `CORREO_TIENDA=correo@tienda.com` la tienda recibe un aviso de cada pedido nuevo de un cliente.
- Hace falta `EMAIL_USER` y `EMAIL_PASS` (clave de aplicación de Gmail) para que se envíen de verdad.
- **Evitar pedidos repetidos**: cada compra y cada venta de mostrador lleva una clave de un solo uso; si el mismo envío llega dos veces (doble clic, red lenta), el servidor devuelve el mismo pedido y no descuenta el stock otra vez.

## Reseñas

Cada prenda muestra el promedio y las opiniones de sus compradores. Solo los clientes que compraron la prenda (en un pedido no cancelado) pueden dejar una reseña de 1 a 5 estrellas con comentario; pueden editarla o borrarla. El personal ve las reseñas en solo lectura y puede borrar cualquiera.

## Pruebas locales de correo

Con `CORREO_EN_CONSOLA=si` en el `.env`, ningún correo se envía: el enlace de recuperación se escribe en el registro del servidor (`[RECUPERACIÓN] enlace: …`) y los demás correos como `[CORREO] a … | asunto | texto`, entre ellos el enlace para confirmar el correo. No lo uses en producción.

## Páginas legales

`/politicas-de-uso` y `/privacy-policy`. Completa lo que dice «[completar por la tienda]» (razón social, NIT y dirección) antes de publicar. El registro exige aceptarlas.
