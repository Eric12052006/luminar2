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
- **Gestión de Inventario**: Registro de productos, stock por talla, historial de movimientos y notificación sobre bajas en inventario.
- **Gestión de Ventas**: Registro de ventas con validación de productos, canal de venta, método de pago, historial de cada pedido y reportes.
- **Canal de Ventas en Línea**: Plataforma eCommerce para que los clientes puedan realizar compras en línea de manera conveniente.
- **Registro y Login de Usuarios**: Registro de clientes y empleados con validación y hasheo seguro de contraseñas utilizando **bcryptjs**; ingreso con Google para clientes y verificación en dos pasos para el personal.
- **Análisis de Datos**: Herramientas para la recopilación y análisis de datos de ventas que faciliten la toma de decisiones.

## Tecnologías Utilizadas
- **Node.js** (22 o más): Entorno de ejecución para JavaScript del lado del servidor.
- **Express**: Framework web para Node.js.
- **MySQL**: Base de datos de producción. Para probar en tu equipo se puede usar **SQLite** sin instalar nada.
- **Sequelize**: ORM para facilitar las operaciones en la base de datos.
- **bcryptjs**: Librería para hashear contraseñas y asegurar la seguridad de la información de los usuarios.
- **dotenv**: Para la gestión de variables de entorno.
- **HTML, CSS, JavaScript**: Tecnologías para el diseño del front-end y la interfaz del sistema.

## Instalación y cómo ejecutarlo
Necesitas Node.js 22 o más reciente.

1. Descarga el proyecto y entra a su carpeta:
   ```bash
   git clone https://github.com/Eric12052006/luminar2.git
   cd luminar2
   ```
2. `npm install`
3. Copia `.env.example` a `.env` y completa los valores (ver la tabla de abajo). Para probar sin MySQL deja `DB_DIALECT=sqlite`; la base queda en el archivo `revision-local.sqlite`.
4. `npm start` (o `npm run dev` con recarga automática). Al arrancar el servidor crea las tablas, aplica las migraciones que falten y crea los tres niveles de acceso.
5. Crea el administrador (ver más abajo) y entra en `http://localhost:5000`.
6. Opcional, datos de ejemplo: con `ADMIN_EMAIL` y `ADMIN_PASSWORD` definidos, `npm run seed` carga categorías, 16 prendas con imagen, clientes y pedidos inventados, y crea el administrador.

### Variables de entorno
`.env.example` explica cada una. Las principales:

| Variable | Para qué sirve |
|---|---|
| `JWT_SECRET` | Firma las sesiones. Obligatoria en producción: 32 caracteres o más, aleatorios. |
| `DB_DIALECT`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Base de datos (`mysql` en producción, `sqlite` para probar). |
| `DB_STORAGE` | Archivo de la base cuando `DB_DIALECT=sqlite` (por defecto `revision-local.sqlite`). |
| `PORT` | Puerto del servidor (por defecto 5000; las plataformas de alojamiento lo ponen solas). |
| `APP_URL` | Dirección pública de la tienda, usada en los enlaces de los correos. |
| `EMAIL_USER`, `EMAIL_PASS` | Cuenta de correo (clave de aplicación de Gmail) para enviar de verdad. |
| `CORREO_TIENDA` | Correo de la tienda: recibe el aviso de cada pedido nuevo de un cliente. |
| `VERIFICAR_CORREO` | `si` o `no`: pedir confirmar el correo al registrarse. Por defecto sí en producción, no en local. |
| `CLAVE_2FA` | Clave que cifra los secretos de la verificación en dos pasos. Recomendada en producción: 32 o más caracteres aleatorios, distinta de `JWT_SECRET`. |
| `GOOGLE_CLIENT_ID` | Activa el ingreso con Google para clientes (ver más abajo). |
| `PLAZO_PAGO_HORAS` | Horas para pagar un pedido antes de que se cancele solo (48; `0` lo apaga). |
| `TRUST_PROXY` | `1` si la tienda está detrás de un proxy (Railway, Render…). |
| `LIMITE_PETICIONES`, `LIMITE_ESCRITURAS`, `LIMITE_INGRESOS`, `LIMITE_RECUPERACION`, `LIMITE_CUENTAS` | Límites de peticiones (ver «Seguridad»). |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Solo para crear el administrador y los datos de ejemplo. |

Para generar una clave aleatoria: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

### Crear el primer administrador
La tienda no trae ninguna cuenta. Con `ADMIN_EMAIL` y `ADMIN_PASSWORD` (en `.env` o en las variables del servidor) ejecuta una vez:

```bash
npm run crear-admin
```

Si la cuenta ya existe, le restablece la contraseña (sirve si se pierde el acceso). Después puedes quitar `ADMIN_PASSWORD` del entorno.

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

### Verificación en dos pasos (personal del panel)
Quien tiene acceso al panel puede activarla en **Mi perfil**: escanea un código QR con una app de autenticación (Google Authenticator, Authy…) y recibe códigos de respaldo de un solo uso. Al ingresar, después de la contraseña se pide el código de 6 dígitos; tras 5 errores se bloquea 15 minutos. Los secretos se guardan cifrados con `CLAVE_2FA`.
- Si cambias `CLAVE_2FA`, los secretos guardados dejan de poder leerse: quien la tenga activada entra con un código de respaldo, o un administrador se la quita desde el panel.
- Si alguien perdió el celular y los códigos y no hay otro administrador: `node scripts/reiniciar-2fa.js correo@ejemplo.com`. Queda anotado en **Actividad**.

### Ingreso con Google (clientes)
Solo para clientes; el personal entra con contraseña. Para activarlo:
1. En Google Cloud Console crea un «ID de cliente de OAuth» de tipo «Aplicación web».
2. En «Orígenes autorizados de JavaScript» agrega la dirección de tu tienda (por ejemplo `https://tutienda.com`; para probar en tu equipo, `http://localhost:5000`).
3. Pon ese ID en `GOOGLE_CLIENT_ID`. Es público, no un secreto. Sin él, el botón no aparece.

Si el correo de Google ya tiene cuenta con contraseña, no se mezclan: se le pide entrar con su contraseña. Quien entra con Google por primera vez debe aceptar las políticas, igual que al registrarse.

### Direcciones de envío guardadas
Cada cliente guarda hasta 10 direcciones en **Mi perfil → Mis direcciones** (la primera queda como principal). Al pagar elige una guardada o escribe otra. El pedido guarda una **copia** del texto de la dirección: editar o borrar la dirección después no cambia pedidos ya hechos. Las direcciones se borran junto con la cuenta.

## Seguridad
- Nunca subas `.env` al repositorio. Si una clave llegó a estar publicada, cámbiala.
- En producción `JWT_SECRET` debe tener al menos 32 caracteres.
- **Sesiones cerradas y códigos de recuperación** se guardan en la base de datos (tablas `SesionesCerradas` y `CodigosRecuperacion`; el código va cifrado), así que un reinicio del servidor no los pierde. Con un `JWT_SECRET` fijo, una cookie copiada de una sesión cerrada no vuelve a servir.
- **Límite de peticiones a la API** por IP: 300 por minuto en total y 60 por minuto para guardar cambios; ingresar, 10 por minuto; pedir enlaces de recuperación de contraseña, 5 cada 15 minutos; crear cuentas, 20 por hora. Se cambian con `LIMITE_PETICIONES`, `LIMITE_ESCRITURAS`, `LIMITE_INGRESOS`, `LIMITE_RECUPERACION` y `LIMITE_CUENTAS`. Los contadores viven en memoria y se reinician con el servidor.
- **Detrás de un proxy** (Railway, Render…) pon `TRUST_PROXY=1`; sin eso todos los visitantes parecen tener la misma IP. No lo actives si el servidor recibe a los visitantes directamente: cualquiera podría inventar su IP y saltarse los límites.
- Los límites y las sesiones cerradas viven en la memoria y la base de **un solo servidor**. Si algún día corres varias copias de la tienda a la vez, hay que moverlos a un almacén compartido (por ejemplo Redis).

## Stock por talla y movimientos de inventario
Cada prenda lleva las unidades de **cada talla** (tabla `Variantes`); el total de la prenda (`cantidad_stock`) es siempre la suma. El carrito, la lista de deseos, el pedido y "Nueva venta" comprueban la talla elegida y los pedidos descuentan (y al cancelarse devuelven) de esa talla. En **Productos** el formulario y "Ajustar stock" tienen una fila por talla; una prenda sin tallas usa una sola fila sin nombre ("talla única").
- En la API: `stock_tallas` es un objeto `{ "S": 2, "M": 0 }`. Cambiar solo `cantidad_stock` funciona únicamente en prendas de una sola talla.
- **Cada entrada o salida de unidades queda anotada** (tabla `MovimientosInventario`): prenda, talla, cuántas, cuántas quedan, motivo, pedido y quién. Para cada talla, la suma de sus movimientos es su stock. Las ventas, cancelaciones, vencimientos y ajustes manuales (con motivo) lo anotan; se consultan en el panel con el permiso de productos y nadie puede editarlos.
- Las prendas que ya existían antes de esta función reciben sus tallas repartiendo el stock **en partes iguales** entre las tallas de su lista (el aviso sale en el registro del servidor) y un saldo inicial en los movimientos. Revisa ese reparto en Productos y corrígelo con las unidades reales.
- La lista de tallas admite 40 caracteres. En MySQL el servidor ensancha la columna al arrancar; esa parte no se probó en MySQL.

## Fotos de las prendas
Las fotos se guardan en la **base de datos** (tabla `Imagenes`), no en archivos del servidor, así que sobreviven a un despliegue nuevo en plataformas donde el disco se borra. Solo se aceptan imágenes JPG, PNG, WEBP o GIF y pesan hasta 3 MB.

**Varias fotos por prenda, cada una con su color** (tabla `FotosProducto`): en **Productos → Editar** cada prenda admite hasta 8 fotos y a cada una se le asigna uno de los colores de la prenda (o «Todos los colores»). La primera es la principal: es la que se ve en las listas y antes de elegir color. Se puede hacer principal otra foto, cambiarle el color o quitarla. En la tienda, al elegir un color en el detalle de la prenda se ven las fotos de ese color seguidas de las de «todos los colores»; si ese color no tiene fotos propias se ven las generales, y el carrito muestra la foto del color elegido. Un color solo se puede quitar de la prenda cuando ninguna foto lo usa. Las prendas que ya existían conservan su foto como primera foto (con su color, si la prenda tiene uno solo).
- En la API (`POST`/`PUT /api/product`, formulario con archivos): `imagenes` es la foto principal y `fotos` las demás; `imagenes_color` y `fotos_colores` (lista JSON, un color por archivo) dicen a qué color corresponde cada una; al editar también `fotos_quitar` (lista de `foto_id`), `fotos_recolorear` (`{ "foto_id": "Color" }`) y `foto_principal` (`foto_id`). La prenda devuelve `Fotos: [{ foto_id, ruta, color, orden }]`.
- Esto cambia solo la foto: el stock sigue siendo por talla, no por color.

## Pedidos
- **Canal de venta y método de pago**: al registrar una venta el personal elige el canal (tienda, WhatsApp, Instagram, teléfono u otro) y, al registrar un pago, el método (efectivo, tarjeta, transferencia, Nequi, Daviplata, contra entrega u otro). Los pedidos de clientes son siempre del canal web. Los reportes cuentan por canal y por método. Un pago completado necesita un método real.
- **Historial de cada pedido**: queda anotada la creación, cada cambio de estado, los pagos, quién lo hizo y cuándo; también lo que hace el sistema por su cuenta (por ejemplo, cancelar un pedido vencido).
- **Pedidos sin pagar**: un pedido que hace un cliente aparta el stock solo por un plazo (`PLAZO_PAGO_HORAS`, 48 por defecto; `0` lo apaga). Pasado el plazo, si no hay un pago **completado**, el pedido se cancela solo, las prendas vuelven a su talla, el pago "Por confirmar" que dejó el carrito pasa a fallido y el cliente recibe un correo. El personal que confirma el pedido (o cambia su estado) lo libera del plazo. Los pedidos de mostrador no vencen. El servidor lo revisa al arrancar y cada 10 minutos.
- **Evitar pedidos repetidos**: cada compra y cada venta de mostrador lleva una clave de un solo uso; si el mismo envío llega dos veces (doble clic, red lenta), el servidor devuelve el mismo pedido y no descuenta el stock otra vez.

## Correo
- **Confirmar el correo** al registrarse: `VERIFICAR_CORREO=si` (por defecto activo en producción y apagado en local). Quien se registra solo recibe un enlace (vale 48 horas, se guarda cifrado) y no puede ingresar hasta abrirlo; puede pedir otro en `/verificar-correo`. Las cuentas que ya existían y las que crea el personal quedan confirmadas.
- **Correos de pedidos**: el cliente recibe uno al hacer el pedido y cada vez que el personal cambia su estado (confirmado, enviado, entregado, cancelado) o el pedido vence. Con `CORREO_TIENDA=correo@tienda.com` la tienda recibe un aviso de cada pedido nuevo de un cliente.
- Hace falta `EMAIL_USER` y `EMAIL_PASS` (clave de aplicación de Gmail) para que se envíen de verdad.

## Reseñas
Cada prenda muestra el promedio y las opiniones de sus compradores. Solo los clientes que ya **recibieron** la prenda (pedido entregado) pueden dejar una reseña de 1 a 5 estrellas con comentario; pueden editarla o borrarla. El personal ve las reseñas en solo lectura y puede borrar cualquiera.

## Datos personales: consentimiento y bitácora
- **Consentimiento**: registrarse exige aceptar las políticas, y el personal que crea la ficha de un cliente confirma que el cliente autorizó el uso de sus datos. Cada aceptación guarda qué se aceptó, la versión de las políticas (`VERSION_POLITICAS` en `config.js`), la fecha y por qué vía (formulario, Google, personal). Los registros de consentimiento se conservan aunque la cuenta se borre, como prueba. Si cambias el texto de las políticas, cambia también esa fecha y la de las dos páginas; todavía no hay un aviso que pida volver a aceptar a quien aceptó una versión anterior.
- **Bitácora de cambios** (pantalla **Actividad**, solo el administrador): quién cambió qué y cuándo (prendas, precios, stock, pedidos, usuarios, permisos…), con el valor de antes y de después. Nunca guarda contraseñas, notas, reseñas ni datos de contacto de clientes (teléfono, dirección, correo): de esos campos solo anota que cambiaron. Nada la edita ni la borra. Si anotar falla, la operación sigue y el error queda en el registro del servidor.

## Hora de Colombia
Todas las fechas que ven las personas (pantallas, reportes, correos, filtros) están en hora de Colombia (UTC-5, sin cambio de horario), sin importar dónde esté el servidor. En la base se guardan en UTC.

## Base de datos y migraciones
Cada cambio en la estructura de la base es un archivo numerado en `migrations/` (`001-…`, `002-…`). Al arrancar, una base nueva se crea completa; una base existente recibe, en orden, solo las migraciones que le faltan (quedan anotadas en la tabla `Migraciones`). Solo se avanza: no hay «deshacer», así que **haz una copia de la base antes de actualizar una tienda con datos**. La siguiente migración lleva el número 016. Las migraciones se probaron en SQLite; en MySQL no.

## Pruebas
```bash
npm test
```
Corre todas las pruebas automáticas (más de 400, unos dos minutos). No necesitan claves ni una base instalada: cada archivo levanta su propio servidor con una base SQLite temporal y cuentas inventadas. Cubren permisos, cuentas, sesiones, pedidos, stock por talla, vencimientos, correos, límites, consentimiento, bitácora, fechas, direcciones, Google (con un «Google» de mentira) y las migraciones. En GitHub corren solas en cada cambio (`.github/workflows/pruebas.yml`).

Las cuentas y contraseñas que aparecen en `tests/` son inventadas y solo existen en bases temporales: **no las uses nunca en una tienda real**.

## Publicación
La tienda necesita un servidor de Node 22 (o Docker) y una base MySQL. Antes de publicar:
1. Define las variables de entorno (al menos `NODE_ENV=production`, `JWT_SECRET`, la base de datos, `APP_URL`, `EMAIL_USER`/`EMAIL_PASS` y `TRUST_PROXY=1` si hay proxy) en el panel de tu alojamiento, nunca en el repositorio.
2. Arranca la tienda y ejecuta `npm run crear-admin` una vez con `ADMIN_EMAIL` y `ADMIN_PASSWORD`.
3. Completa los datos legales (ver abajo) y revisa que `/healthz` responda `{"estado":"ok"}`.

Archivos listos: `Dockerfile` (imagen de producción con usuario sin privilegios y revisión de salud), `Procfile`, `railway.json` y `render.yaml` (plantilla para Render). `/healthz` comprueba que el servidor y su base respondan, y al recibir la orden de apagado (SIGTERM, como en cada despliegue nuevo) el servidor deja terminar las peticiones en curso, cierra la base y sale.

> **Sin probar:** los archivos de Docker, Railway y Render, y todo contra MySQL, se escribieron pero no se pudieron probar en el equipo de desarrollo (no tenía Docker ni MySQL). Haz una primera publicación de prueba antes de abrir la tienda al público.

## Lo que todavía no incluye
Pasarela de pagos en línea (hoy el personal confirma cada pago a mano), cálculo y seguimiento de envíos, facturación electrónica y devoluciones.

## Pruebas locales de correo
Con `CORREO_EN_CONSOLA=si` en el `.env`, ningún correo se envía: el enlace de recuperación se escribe en el registro del servidor (`[RECUPERACIÓN] enlace: …`) y los demás correos como `[CORREO] a … | asunto | texto`, entre ellos el enlace para confirmar el correo. No lo uses en producción.

## Páginas legales
`/politicas-de-uso` y `/privacy-policy`. Completa lo que dice «[completar por la tienda]» (razón social, NIT y dirección) antes de publicar. El registro exige aceptarlas.
