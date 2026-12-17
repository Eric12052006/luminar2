'use strict';
// Movimientos de inventario: cada entrada o salida de unidades queda anotada (prenda, talla, cuántas, cuántas quedan,
// motivo, pedido y quién). Para cada talla, la suma de sus movimientos es siempre igual al stock que tiene.

delete process.env.ZONA_HORARIA; // las pruebas fijan la zona de Colombia
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { crearServidor, CUENTAS } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const { hoy, diaSiguiente } = require('../utils/fechas');

const formulario = (campos) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  return f;
};
const sqliteFecha = (date) => date.toISOString().replace('T', ' ').replace('Z', ' +00:00');

// Compara, talla por talla, el stock guardado con la suma de sus movimientos.
async function descuadres(archivo) {
  const db = abrir(archivo);
  try {
    return await db.todas(`SELECT v.producto_id, v.talla, v.stock, COALESCE(SUM(m.cantidad), 0) AS suma
      FROM Variantes v LEFT JOIN MovimientosInventario m ON m.producto_id = v.producto_id AND m.talla = v.talla
      GROUP BY v.producto_id, v.talla, v.stock HAVING v.stock <> COALESCE(SUM(m.cantidad), 0)`);
  } finally { await db.cerrar(); }
}

describe('movimientos de inventario', () => {
  let srv; let admin; let vendedor; let cliente; let categoria;
  let n = 0;
  const crearPrenda = async (tallas, extra = {}) => {
    n += 1;
    const r = await admin.f('POST', '/api/product', formulario({ nombre_producto: `Prenda inventario ${n}`, precio: '50000', categoria_id: String(categoria), color: 'Azul', estado: 'activo', stock_tallas: tallas, ...extra }));
    assert.equal(r.s, 201, r.texto);
    return r.j.producto_id;
  };
  const movimientos = async (sesion, consulta = '') => {
    const r = await sesion.get(`/api/inventario/movimientos${consulta}`);
    assert.equal(r.s, 200, r.texto);
    return r.j;
  };
  // Los movimientos de una prenda, del más antiguo al más reciente, en forma corta.
  const resumen = async (id) => (await movimientos(admin, `?producto_id=${id}&limite=200`)).movimientos
    .slice().reverse().map((m) => [m.tipo, m.talla, m.cantidad, m.stock_resultante, m.motivo]);
  const comprar = async (productoId, talla, cantidad, sesion = cliente) => {
    n += 1;
    const r = await sesion.post('/api/order', { detalles: [{ producto_id: productoId, talla, cantidad }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-inventario-${n}-prueba` });
    assert.equal(r.s, 201, r.texto);
    return r.j;
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
    const c = await admin.post('/api/category', { nombre_categoria: 'Vestidos de prueba' });
    assert.equal(c.s, 201, c.texto);
    categoria = c.j.categoria_id;
  });
  after(() => srv && srv.detener());

  test('al crear una prenda, cada talla con unidades queda como stock inicial', async () => {
    const id = await crearPrenda({ S: 5, M: 3, L: 0 });
    assert.deepEqual(await resumen(id), [['inicial', 'S', 5, 5, 'Stock inicial'], ['inicial', 'M', 3, 3, 'Stock inicial']]);
    const [primero] = (await movimientos(admin, `?producto_id=${id}`)).movimientos;
    assert.equal(primero.responsable, 'Administrador Luminar', 'quien la creó');
    assert.equal(primero.quien, 'Administrador Luminar');
    assert.match(primero.producto, /Prenda inventario/);
    assert.equal(primero.orden_id, null);
  });

  test('una venta descuenta de su talla y anota el pedido y quién compró', async () => {
    const id = await crearPrenda({ S: 5, M: 3 });
    const orden = await comprar(id, 'S', 2);
    const [venta] = (await movimientos(admin, `?producto_id=${id}`)).movimientos;
    assert.equal(venta.tipo, 'venta');
    assert.equal(venta.talla, 'S');
    assert.equal(venta.cantidad, -2);
    assert.equal(venta.stock_resultante, 3);
    assert.equal(venta.orden_id, orden.orden_id);
    assert.equal(venta.codigo_orden, orden.codigo_orden);
    assert.equal(venta.responsable, 'Camila Cliente');
  });

  test('cancelar el pedido devuelve las unidades y lo anota con el motivo', async () => {
    const id = await crearPrenda({ S: 5 });
    const orden = await comprar(id, 'S', 2);
    assert.equal((await vendedor.put(`/api/order/${orden.orden_id}`, { estado: 'cancelada' })).s, 200);
    assert.deepEqual(await resumen(id), [['inicial', 'S', 5, 5, 'Stock inicial'], ['venta', 'S', -2, 3, 'Venta'], ['devolucion', 'S', 2, 5, 'Pedido cancelado']]);
    const [devolucion] = (await movimientos(admin, `?producto_id=${id}`)).movimientos;
    assert.equal(devolucion.responsable, 'Vendedora Prueba');
    assert.equal(devolucion.orden_id, orden.orden_id);
  });

  test('eliminar un pedido que seguía descontando también devuelve las unidades', async () => {
    const id = await crearPrenda({ M: 4 });
    const orden = await comprar(id, 'M', 3);
    assert.equal((await vendedor.delete(`/api/order/${orden.orden_id}`)).s, 200);
    assert.deepEqual((await resumen(id)).pop(), ['devolucion', 'M', 3, 4, 'Pedido eliminado']);
  });

  test('ajustar el stock anota solo las tallas que cambian, con el motivo que se dio', async () => {
    const id = await crearPrenda({ S: 5, M: 3 });
    const r = await admin.put(`/api/product/${id}`, { stock_tallas: { S: 10, M: 3, L: 4 }, motivo_stock: 'Entrada de mercancía' });
    assert.equal(r.s, 200, r.texto);
    assert.deepEqual((await resumen(id)).slice(2), [['ajuste', 'S', 5, 10, 'Entrada de mercancía'], ['ajuste', 'L', 4, 4, 'Entrada de mercancía']]);
  });

  test('sin motivo queda como ajuste manual; quitar una talla anota la salida de sus unidades', async () => {
    const id = await crearPrenda({ S: 5, M: 3 });
    assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 4, M: 3 } })).s, 200);
    assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 4 } })).s, 200);
    assert.deepEqual((await resumen(id)).slice(2), [['ajuste', 'S', -1, 4, 'Ajuste manual'], ['ajuste', 'M', -3, 0, 'Talla eliminada']]);
  });

  test('editar la prenda sin tocar el stock no anota nada', async () => {
    const id = await crearPrenda({ S: 5 });
    assert.equal((await admin.put(`/api/product/${id}`, { precio: '65000' })).s, 200);
    assert.equal((await admin.put(`/api/product/${id}`, { stock_tallas: { S: 5 }, motivo_stock: 'Conteo físico' })).s, 200, 'mismo stock');
    assert.equal((await resumen(id)).length, 1);
  });

  test('una prenda de talla única funciona igual', async () => {
    const id = await crearPrenda({ '': 7 });
    const orden = await comprar(id, undefined, 1);
    assert.ok(orden.orden_id);
    assert.deepEqual(await resumen(id), [['inicial', '', 7, 7, 'Stock inicial'], ['venta', '', -1, 6, 'Venta']]);
    assert.equal((await movimientos(admin, `?producto_id=${id}`)).movimientos[0].talla, '');
  });

  test('un motivo demasiado largo se rechaza y no cambia el stock', async () => {
    const id = await crearPrenda({ S: 5 });
    const r = await admin.put(`/api/product/${id}`, { stock_tallas: { S: 9 }, motivo_stock: 'x'.repeat(101) });
    assert.equal(r.s, 400);
    assert.match(r.j.message, /100/);
    assert.deepEqual(await resumen(id), [['inicial', 'S', 5, 5, 'Stock inicial']]);
  });

  test('eliminar la prenda anota la baja de sus unidades y los movimientos se conservan', async () => {
    const id = await crearPrenda({ S: 2, M: 1, L: 0 });
    assert.equal((await admin.delete(`/api/product/${id}`)).s, 200);
    const lista = (await movimientos(admin, `?producto_id=${id}&limite=200`)).movimientos;
    assert.deepEqual(lista.slice(0, 2).map((m) => [m.tipo, m.talla, m.cantidad, m.stock_resultante, m.motivo]).sort(), [['baja', 'M', -1, 0, 'Prenda eliminada'], ['baja', 'S', -2, 0, 'Prenda eliminada']]);
    assert.match(lista[0].producto, /Prenda inventario/, 'el nombre queda guardado aunque la prenda ya no exista');
  });

  test('para cada talla, la suma de los movimientos es su stock', async () => {
    assert.deepEqual(await descuadres(srv.archivo), []);
  });

  test('filtros: por prenda, talla, tipo y fechas; con páginas', async () => {
    const id = await crearPrenda({ S: 9, M: 9 });
    await comprar(id, 'S', 1);
    await comprar(id, 'S', 1);
    await comprar(id, 'M', 1);
    assert.equal((await movimientos(admin, `?producto_id=${id}`)).total, 5);
    assert.equal((await movimientos(admin, `?producto_id=${id}&tipo=venta`)).total, 3);
    assert.equal((await movimientos(admin, `?producto_id=${id}&tipo=venta&talla=S`)).total, 2);
    const pagina2 = await movimientos(admin, `?producto_id=${id}&limite=2&pagina=2`);
    assert.equal(pagina2.movimientos.length, 2);
    assert.equal(pagina2.total, 5);
    assert.equal(pagina2.pagina, 2);
    assert.equal(pagina2.limite, 2);
    const dia = hoy(); // el día de la tienda (hora de Colombia)
    assert.equal((await movimientos(admin, `?producto_id=${id}&desde=${dia}&hasta=${dia}`)).total, 5);
    assert.equal((await movimientos(admin, `?producto_id=${id}&desde=${diaSiguiente(dia)}`)).total, 0, 'desde mañana no hay nada');
    assert.equal((await movimientos(admin, `?producto_id=${id}&desde=2000-01-01&hasta=2000-01-02`)).total, 0);
    const sinFiltro = await movimientos(admin, '');
    assert.ok(sinFiltro.total >= 5 && sinFiltro.movimientos.length <= 50, 'sin filtros devuelve la lista general');
    const ordenados = sinFiltro.movimientos.map((m) => m.movimiento_id);
    assert.deepEqual([...ordenados].sort((a, b) => b - a), ordenados, 'del más reciente al más antiguo');
  });

  test('parámetros raros dan un error claro, no un fallo del servidor', async () => {
    for (const consulta of ['?producto_id=abc', '?producto_id=-1', '?tipo=inventado', '?desde=ayer', '?hasta=2026-02-30', '?pagina=0', '?pagina=x', '?limite=0', '?limite=abc']) {
      const r = await admin.get(`/api/inventario/movimientos${consulta}`);
      assert.equal(r.s, 400, `${consulta} -> ${r.s} ${r.texto}`);
      assert.ok(r.j.message);
    }
    const grande = await movimientos(admin, '?limite=100000');
    assert.equal(grande.limite, 200, 'el límite máximo es 200');
  });

  test('quién puede verlos: el personal con permiso de productos, nadie más; y nadie puede escribirlos', async () => {
    assert.equal((await srv.nueva().get('/api/inventario/movimientos')).s, 401);
    assert.equal((await cliente.get('/api/inventario/movimientos')).s, 403);
    assert.equal((await vendedor.get('/api/inventario/movimientos')).s, 200);
    const sinProductos = await admin.post('/api/user', { nombre: 'Solo', apellido: 'Ventas', correo_electronico: 'soloventas@prueba.test', contrasena: 'Clave-12345', rol_id: 2, permisos: ['ventas.ver'] });
    assert.equal(sinProductos.s, 201, sinProductos.texto);
    const s = await srv.entrar({ correo: 'soloventas@prueba.test', clave: 'Clave-12345' });
    assert.equal((await s.get('/api/inventario/movimientos')).s, 403);
    for (const sesion of [admin, vendedor, cliente]) {
      for (const metodo of ['POST', 'PUT', 'DELETE']) {
        const r = await sesion.f(metodo, '/api/inventario/movimientos', metodo === 'DELETE' ? undefined : { cantidad: 100 });
        assert.ok([404, 403, 400].includes(r.s), `${metodo} respondió ${r.s}`);
      }
    }
  });
});

describe('pedidos vencidos', () => {
  let srv; let admin; let cliente; let id;
  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Faldas de prueba' })).j.categoria_id;
    const p = await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Falda que vence', precio: '30000', categoria_id: String(categoria), color: 'Verde', estado: 'activo', stock_tallas: { M: 6 } }));
    id = p.j.producto_id;
    const o = await cliente.post('/api/order', { detalles: [{ producto_id: id, talla: 'M', cantidad: 2 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: 'clave-inventario-vence' });
    assert.equal(o.s, 201, o.texto);
    await srv.parar();
    const db = abrir(srv.archivo);
    await db.correr('UPDATE Ordenes SET vence_en = ? WHERE orden_id = ?', [sqliteFecha(new Date(Date.now() - 3600e3)), o.j.orden_id]);
    await db.cerrar();
    await srv.reiniciar();
    await srv.esperarSalida(/Pedidos vencidos y cancelados: 1/);
  });
  after(() => srv && srv.detener());

  test('las unidades vuelven por el sistema, con su motivo', async () => {
    const r = await admin.get(`/api/inventario/movimientos?producto_id=${id}`);
    assert.equal(r.s, 200, r.texto);
    const [devolucion] = r.j.movimientos;
    assert.equal(devolucion.tipo, 'devolucion');
    assert.equal(devolucion.cantidad, 2);
    assert.equal(devolucion.stock_resultante, 6);
    assert.equal(devolucion.motivo, 'Pedido vencido sin pago');
    assert.equal(devolucion.responsable, null);
    assert.equal(devolucion.quien, 'Sistema');
    assert.deepEqual(await descuadres(srv.archivo), []);
  });
});

describe('inventario que ya existía antes de los movimientos', () => {
  let srv; let admin;
  before(async () => {
    srv = await crearServidor({
      admin: false,
      preparar: async (archivo) => {
        const db = abrir(archivo);
        await db.ejecutar(fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema-original.sql'), 'utf8'));
        await db.cerrar();
      },
    });
    admin = await srv.entrar({ correo: 'admin@viejo.test', clave: 'Clave-12345' });
  });
  after(() => srv && srv.detener());

  test('cada talla con unidades empieza con un saldo inicial y todo cuadra', async () => {
    const r = await admin.get('/api/inventario/movimientos?limite=200');
    assert.equal(r.s, 200, r.texto);
    const iniciales = r.j.movimientos.filter((m) => m.tipo === 'inicial');
    // El fixture trae "Vestido Original" (S, M y L con 3 cada una), "Blusa Sin Talla" (4) y "Blusa Agotada" (0).
    assert.equal(iniciales.length, 4);
    assert.equal(iniciales.reduce((s, m) => s + m.cantidad, 0), 13);
    assert.ok(iniciales.every((m) => m.motivo === 'Saldo al activar el historial de inventario'));
    assert.deepEqual(await descuadres(srv.archivo), []);
  });

  test('desde ahí los movimientos nuevos se suman al saldo', async () => {
    const prenda = (await admin.get('/api/product')).j.find((p) => p.nombre_producto === 'Vestido Original');
    assert.equal((await admin.put(`/api/product/${prenda.producto_id}`, { stock_tallas: { S: 5, M: 3, L: 3 }, motivo_stock: 'Conteo físico' })).s, 200);
    const [ultimo] = (await admin.get(`/api/inventario/movimientos?producto_id=${prenda.producto_id}`)).j.movimientos;
    assert.deepEqual([ultimo.tipo, ultimo.talla, ultimo.cantidad, ultimo.stock_resultante, ultimo.motivo], ['ajuste', 'S', 2, 5, 'Conteo físico']);
    assert.deepEqual(await descuadres(srv.archivo), []);
  });
});
