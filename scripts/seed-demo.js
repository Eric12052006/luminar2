// node scripts/seed-demo.js
// Llena la base local (SQLite) con datos inventados: categorías, prendas con imágenes dibujadas aquí,
// algunos clientes y una cuenta administradora. Se puede ejecutar varias veces sin duplicar nada.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { crearConexion } = require('../utils/conexion');
const { prepararBase } = require('../utils/migraciones');
const { asegurarAdmin } = require('../utils/admin');

// Solo para bases SQLite locales; el archivo se elige con DB_STORAGE (por defecto revision-local.sqlite).
process.env.DB_DIALECT = 'sqlite';
const { sequelize, models } = crearConexion();
const { Client, Category, Product, Order, OrderDetail, Payment, HistorialPedido } = models;

// ---------- Imágenes: prendas dibujadas en SVG ----------
const oscuro = (hex, f = 0.72) => '#' + hex.slice(1).match(/../g).map((h) => Math.round(parseInt(h, 16) * f).toString(16).padStart(2, '0')).join('');
const FORMAS = {
  vestido: '<path d="M165 120 L200 150 L235 120 L255 140 L245 215 Q300 300 330 440 Q200 470 70 440 Q100 300 155 215 L145 140 Z"/><path d="M155 215 Q200 232 245 215" fill="none"/>',
  blusa: '<path d="M150 125 L200 150 L250 125 L335 175 L310 235 L262 215 L262 395 L138 395 L138 215 L90 235 L65 175 Z"/><path d="M175 127 Q200 175 225 127" fill="none"/>',
  falda: '<path d="M135 190 L265 190 L335 430 Q200 460 65 430 Z"/><rect x="135" y="178" width="130" height="22" rx="4"/>',
  blazer: '<path d="M140 125 L200 160 L260 125 L340 170 L322 340 L270 335 L270 420 L130 420 L130 335 L78 340 L60 170 Z"/><path d="M200 160 L168 250 L200 420 M200 160 L232 250 L200 420" fill="none"/><circle cx="205" cy="300" r="5"/><circle cx="205" cy="345" r="5"/>',
  pantalon: '<path d="M135 150 L265 150 L285 440 L215 440 L200 270 L185 440 L115 440 Z"/><rect x="135" y="140" width="130" height="20" rx="4"/>',
  chaqueta: '<path d="M145 130 L200 158 L255 130 L330 170 L318 300 L268 296 L268 360 L132 360 L132 296 L82 300 L70 170 Z"/><path d="M200 158 L200 360" fill="none"/><circle cx="188" cy="230" r="5"/><circle cx="212" cy="230" r="5"/>',
  corse: '<path d="M135 150 Q200 185 265 150 L270 330 Q200 360 130 330 Z"/><path d="M165 195 L165 320 M200 205 L200 335 M235 195 L235 320" fill="none"/>',
  abrigo: '<path d="M135 125 L200 158 L265 125 L345 175 L335 440 L270 440 L270 330 L130 330 L130 440 L65 440 L55 175 Z"/><path d="M200 158 L200 440" fill="none"/><circle cx="188" cy="250" r="5"/><circle cx="188" cy="300" r="5"/>',
};

function svgDe(forma, color) {
  const borde = oscuro(color);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 520" role="img" aria-label="${forma} ${color}">
<defs><linearGradient id="fondo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdeef3"/><stop offset="1" stop-color="#f7d3e0"/></linearGradient>
<linearGradient id="tela" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${oscuro(color, 0.88)}"/></linearGradient></defs>
<rect width="400" height="520" fill="url(#fondo)"/>
<ellipse cx="200" cy="486" rx="120" ry="12" fill="#c46b8b" opacity="0.18"/>
<path d="M200 70 L200 92 M200 92 L120 125 Q200 112 280 125 Z" fill="none" stroke="#b08a3e" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="200" cy="64" r="8" fill="none" stroke="#b08a3e" stroke-width="5"/>
<g fill="url(#tela)" stroke="${borde}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">${FORMAS[forma]}</g>
</svg>
`;
}

// ---------- Datos inventados ----------
const CATEGORIAS = ['Vestidos', 'Blusas', 'Faldas', 'Blazers', 'Pantalones', 'Chaquetas', 'Corsés', 'Abrigos'];
const PRENDAS = [
  ['Vestido Aurora', 'Vestidos', 'vestido', '#d4608a', 'M', 'Rosa fucsia', 129900, 8, 'Vestido de corte campana, ideal para fiestas de día.'],
  ['Vestido Lirio', 'Vestidos', 'vestido', '#8e6bb5', 'S', 'Lila', 119900, 5, 'Vestido ligero con caída suave y falda amplia.'],
  ['Vestido Alba', 'Vestidos', 'vestido', '#e8a0a8', 'L', 'Rosa palo', 124900, 3, 'Vestido elegante para ocasiones especiales.'],
  ['Blusa Jazmín', 'Blusas', 'blusa', '#f2c4d4', 'M', 'Rosa claro', 59900, 12, 'Blusa de manga amplia y cuello en V.'],
  ['Blusa Marfil', 'Blusas', 'blusa', '#efe3cf', 'S', 'Marfil', 54900, 9, 'Blusa básica que combina con todo.'],
  ['Blusa Cereza', 'Blusas', 'blusa', '#b8324f', 'L', 'Cereza', 62900, 6, 'Blusa fluida con acabado satinado.'],
  ['Falda Brisa', 'Faldas', 'falda', '#c98bb0', 'M', 'Malva', 74900, 7, 'Falda en A, cómoda y versátil.'],
  ['Falda Dorada', 'Faldas', 'falda', '#d6b25e', 'S', 'Dorado', 79900, 4, 'Falda con brillo suave para noche.'],
  ['Blazer Escarlata', 'Blazers', 'blazer', '#c2385a', 'M', 'Escarlata', 149900, 10, 'Blazer entallado de dos botones.'],
  ['Blazer Perla', 'Blazers', 'blazer', '#cfc5d6', 'L', 'Gris perla', 139900, 6, 'Blazer ligero para oficina.'],
  ['Pantalón Sutil', 'Pantalones', 'pantalon', '#7a5c8a', 'M', 'Ciruela', 89900, 11, 'Pantalón de pierna recta y tiro alto.'],
  ['Pantalón Crema', 'Pantalones', 'pantalon', '#e6d8bf', 'S', 'Crema', 84900, 8, 'Pantalón de lino cómodo para el calor.'],
  ['Chaqueta Corta Rosa', 'Chaquetas', 'chaqueta', '#e07aa0', 'S', 'Rosa chicle', 99900, 5, 'Chaqueta corta de estilo urbano.'],
  ['Chaqueta Pastel', 'Chaquetas', 'chaqueta', '#b9d3c8', 'M', 'Menta', 94900, 0, 'Chaqueta ligera en tono pastel (agotada).'],
  ['Corsé Noche', 'Corsés', 'corse', '#3d2a4a', 'S', 'Ciruela oscuro', 69900, 6, 'Corsé estructurado para combinar con blazer.'],
  ['Abrigo Invierno', 'Abrigos', 'abrigo', '#a8526f', 'L', 'Vino rosado', 189900, 4, 'Abrigo largo de paño con dos botones.'],
];
const CLIENTES = [
  ['Laura', 'Gómez', 'laura.gomez@ejemplo.test', '3101112233', 'F'],
  ['Camila', 'Rojas', 'camila.rojas@ejemplo.test', '3114445566', 'F'],
  ['Daniel', 'Pérez', 'daniel.perez@ejemplo.test', '3127778899', 'M'],
];

(async () => {
  await prepararBase({ sequelize, models, log: () => {} });
  const carpeta = path.join(__dirname, '../public/images');

  const categorias = {};
  for (const nombre_categoria of CATEGORIAS) {
    const [c] = await Category.findOrCreate({ where: { nombre_categoria }, defaults: { nombre_categoria, estado: 'activo' } });
    categorias[nombre_categoria] = c.categoria_id;
  }

  let nuevos = 0;
  for (const [nombre, categoria, forma, color, talla, nombreColor, precio, stock, descripcion] of PRENDAS) {
    const archivo = `demo-${nombre.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.svg`;
    fs.writeFileSync(path.join(carpeta, archivo), svgDe(forma, color));
    const [prenda, creado] = await Product.findOrCreate({
      where: { nombre_producto: nombre, categoria_id: categorias[categoria] },
      defaults: { nombre_producto: nombre, descripcion, talla, color: nombreColor, precio, cantidad_stock: stock, categoria_id: categorias[categoria], imagenes: `/images/${archivo}`, estado: stock ? 'activo' : 'agotado' },
    });
    if (creado) {
      nuevos++;
      await models.FotoProducto.create({ producto_id: prenda.producto_id, ruta: prenda.imagenes, color: nombreColor, orden: 0 });
    }
  }

  // El stock de cada prenda se reparte entre las tallas de su lista.
  await require('../utils/variantes').rellenar(models);
  await require('../utils/inventario').saldosIniciales(models, { motivo: 'Datos de ejemplo' });

  for (const [nombre, apellido, correo_electronico, telefono, genero] of CLIENTES) {
    await Client.findOrCreate({ where: { correo_electronico }, defaults: { nombre, apellido, correo_electronico, telefono, genero } });
  }

  // Pedidos de ejemplo repartidos en los últimos seis meses (solo si todavía no hay ninguno).
  if ((await Order.count()) === 0) {
    const clientes = await Client.findAll();
    const prendas = await Product.findAll();
    const estados = ['entregada', 'entregada', 'entregada', 'entregada', 'confirmada', 'pendiente', 'entregada', 'cancelada', 'enviada', 'entregada', 'pendiente', 'entregada', 'entregada', 'en proceso'];
    const metodos = ['Efectivo', 'Tarjeta', 'Transferencia'];
    let semilla = 7;
    const azar = (n) => { semilla = (semilla * 9301 + 49297) % 233280; return Math.floor((semilla / 233280) * n); };
    for (let i = 0; i < estados.length; i++) {
      const fecha = new Date(Date.now() - (i * 11 + azar(6)) * 24 * 60 * 60 * 1000);
      const lineas = [];
      for (let k = 0; k < 1 + azar(3); k++) {
        const prenda = prendas[azar(prendas.length)];
        if (lineas.some((l) => l.producto_id === prenda.producto_id)) continue;
        const cantidad = 1 + azar(2);
        lineas.push({ producto_id: prenda.producto_id, cantidad, precio_unitario: prenda.precio, total: Number(prenda.precio) * cantidad });
      }
      const subtotal = lineas.reduce((t, l) => t + l.total, 0);
      const orden = await Order.create({
        cliente_id: clientes[azar(clientes.length)].cliente_id, codigo_orden: `DEMO-${1000 + i}`, fecha_orden: fecha,
        subtotal, impuestos: 0, descuento: 0, total: subtotal, estado: estados[i], direccion_envio: 'Calle 1 # 2-3, Bogotá',
      });
      await OrderDetail.bulkCreate(lineas.map((l) => ({ ...l, orden_id: orden.orden_id })));
      let metodo = null;
      if (['entregada', 'enviada'].includes(estados[i])) {
        metodo = metodos[azar(3)];
        await Payment.create({ orden_id: orden.orden_id, codigo_pago: `PAGO-DEMO-${1000 + i}`, fecha_pago: fecha, monto: subtotal, metodo_pago: metodo, estado_pago: 'completado' });
      }
      // Historial de ejemplo: cada pedido recorre los estados hasta el que tiene hoy (un evento cada ocho horas, sin pasar de ahora).
      const cuando = (paso) => new Date(Math.min(Date.now(), fecha.getTime() + paso * 8 * 3600e3));
      const evento = (paso, datos) => HistorialPedido.create({ orden_id: orden.orden_id, origen: 'sistema', fecha: cuando(paso), ...datos });
      await evento(0, { tipo: 'creado', mensaje: 'Pedido realizado', estado: 'pendiente' });
      const camino = ['pendiente', 'confirmada', 'en proceso', 'enviada', 'entregada'];
      const hasta = estados[i] === 'cancelada' ? 0 : camino.indexOf(estados[i]);
      for (let paso = 1; paso <= hasta; paso++) {
        if (metodo && paso === 1) await evento(paso, { tipo: 'pago', mensaje: 'Pago registrado', estado: camino[paso - 1], detalle: [metodo, '$' + Number(subtotal).toLocaleString('es-CO'), 'completado'].join(' · ') });
        await evento(paso, { tipo: 'estado', mensaje: 'Pasó de «' + camino[paso - 1] + '» a «' + camino[paso] + '»', estado: camino[paso], estado_anterior: camino[paso - 1] });
      }
      if (estados[i] === 'cancelada') await evento(1, { tipo: 'estado', mensaje: 'Pasó de «pendiente» a «cancelada»', estado: 'cancelada', estado_anterior: 'pendiente' });
    }
  }

  const { usuario, creada } = await asegurarAdmin(models, { correo: process.env.ADMIN_EMAIL, clave: process.env.ADMIN_PASSWORD });

  console.log(`Prendas nuevas: ${nuevos} de ${PRENDAS.length}. Administrador: ${usuario.correo_electronico} (${creada ? 'creado' : 'actualizado'}).`);
  await sequelize.close();
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
