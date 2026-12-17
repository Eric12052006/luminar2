'use strict';
// Bitácora de cambios: quién cambió qué y cuándo en prendas, categorías, pedidos, pagos, cuentas, clientes y reseñas.
// Solo la lee el administrador, ninguna ruta la modifica y nunca guarda contraseñas ni datos personales de los clientes.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor, CUENTAS } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const { hoy } = require('../utils/fechas');

const formulario = (campos) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  return f;
};

describe('bitácora de cambios', () => {
  let srv; let admin; let vendedor; let cliente; let categoria; let prenda; let clienteId;
  let n = 0;
  const bitacora = async (consulta = '') => {
    const r = await admin.get(`/api/bitacora${consulta}`);
    assert.equal(r.s, 200, `${consulta}: ${r.texto}`);
    return r.j;
  };
  const acciones = (r) => r.registros.map((x) => x.accion);
  const venta = (sesion, extra = {}) => {
    n += 1;
    return sesion.post('/api/order', { cliente_id: clienteId, detalles: [{ producto_id: prenda, cantidad: 1 }], clave: `clave-bitacora-${n}-prueba`, ...extra });
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin, vendedor, cliente } = await srv.cuentas());
    categoria = (await admin.post('/api/category', { nombre_categoria: 'Bitácora de prueba' })).j.categoria_id;
    prenda = (await admin.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda base', precio: '20000', categoria_id: String(categoria), color: 'Negro', estado: 'activo', stock_tallas: { M: 100 } }))).j.producto_id;
    clienteId = (await admin.get('/api/client')).j.find((c) => c.correo_electronico === CUENTAS.cliente.correo).cliente_id;
  });
  after(() => srv && srv.detener());

  test('solo el administrador puede leer la bitácora', async () => {
    assert.equal((await vendedor.get('/api/bitacora')).s, 403);
    assert.equal((await cliente.get('/api/bitacora')).s, 403);
    assert.equal((await srv.nueva().get('/api/bitacora')).s, 401);
  });

  test('crear, editar y eliminar una prenda queda anotado con quién lo hizo y qué cambió', async () => {
    const creada = await vendedor.f('POST', '/api/product', formulario({ nombre_producto: 'Prenda de bitácora', precio: '20000', categoria_id: String(categoria), color: 'Negro', estado: 'activo', stock_tallas: { M: 5 } }));
    assert.equal(creada.s, 201, creada.texto);
    const id = creada.j.producto_id;
    assert.equal((await admin.f('PUT', `/api/product/${id}`, formulario({ precio: '25000', color: 'Blanco' }))).s, 200);
    assert.equal((await admin.f('PUT', `/api/product/${id}`, formulario({ precio: '25000' }))).s, 200, 'guardar sin cambiar nada');
    assert.equal((await admin.delete(`/api/product/${id}`)).s, 200);

    const r = await bitacora(`?entidad=producto&entidad_id=${id}`);
    assert.deepEqual(acciones(r), ['producto.eliminar', 'producto.editar', 'producto.crear']);
    const [eliminar, editar, crear] = r.registros;
    assert.equal(crear.quien, 'Vendedora Prueba');
    assert.equal(crear.usuario_id, vendedor.perfil.usuario_id);
    assert.equal(crear.accion_texto, 'Creó una prenda');
    assert.match(crear.resumen, /Prenda de bitácora/);
    assert.deepEqual(crear.detalle.precio, { despues: 20000 });
    assert.deepEqual(crear.detalle.cantidad_stock, { despues: 5 });
    assert.equal(editar.quien, 'Administrador Luminar');
    assert.deepEqual(editar.detalle, { precio: { antes: 20000, despues: 25000 }, color: { antes: 'Negro', despues: 'Blanco' } });
    assert.equal(eliminar.entidad, 'producto');
    assert.equal(eliminar.entidad_id, id);
    assert.deepEqual(eliminar.detalle.nombre_producto, { antes: 'Prenda de bitácora' });
    assert.ok(new Date(eliminar.fecha).getTime() >= new Date(crear.fecha).getTime(), 'de la más reciente a la más antigua');
  });

  test('las categorías también quedan anotadas', async () => {
    const c = await vendedor.post('/api/category', { nombre_categoria: 'Temporada' });
    assert.equal(c.s, 201, c.texto);
    const id = c.j.categoria_id;
    assert.equal((await vendedor.put(`/api/category/${id}`, { nombre_categoria: 'Temporada 2' })).s, 200);
    assert.equal((await vendedor.delete(`/api/category/${id}`)).s, 200);
    const r = await bitacora(`?entidad=categoria&entidad_id=${id}`);
    assert.deepEqual(acciones(r), ['categoria.eliminar', 'categoria.editar', 'categoria.crear']);
    assert.deepEqual(r.registros[1].detalle, { nombre_categoria: { antes: 'Temporada', despues: 'Temporada 2' } });
  });

  test('pedidos: la venta del personal, sus cambios y su eliminación se anotan; la compra de un cliente no', async () => {
    const antes = (await bitacora('?entidad=pedido')).total;
    n += 1;
    const web = await cliente.post('/api/order', { detalles: [{ producto_id: prenda, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-bitacora-${n}-web` });
    assert.equal(web.s, 201, web.texto);
    assert.equal((await bitacora('?entidad=pedido')).total, antes, 'comprar en la web no es una acción del personal');

    const creada = await venta(vendedor, { canal: 'whatsapp', estado: 'pendiente', detalles: [{ producto_id: prenda, cantidad: 2 }] });
    assert.equal(creada.s, 201, creada.texto);
    const id = creada.j.orden_id;
    const cambio = await vendedor.put(`/api/order/${id}`, { estado: 'confirmada', canal: 'instagram', notas: 'Entregar en portería' });
    assert.equal(cambio.s, 200, cambio.texto);
    assert.equal((await vendedor.put(`/api/order/${id}`, { estado: 'confirmada' })).s, 200, 'guardar sin cambiar nada');
    assert.equal((await admin.delete(`/api/order/${id}`)).s, 200);

    const r = await bitacora(`?entidad=pedido&entidad_id=${id}`);
    assert.deepEqual(acciones(r), ['pedido.eliminar', 'pedido.editar', 'pedido.crear']);
    const [eliminar, editar, crear] = r.registros;
    assert.match(crear.resumen, new RegExp(creada.j.codigo_orden));
    assert.deepEqual(crear.detalle.canal, { despues: 'whatsapp' });
    assert.deepEqual(crear.detalle.total, { despues: 40000 });
    assert.deepEqual(editar.detalle, {
      estado: { antes: 'pendiente', despues: 'confirmada' },
      canal: { antes: 'whatsapp', despues: 'instagram' },
      notas: { modificado: true },
    });
    assert.ok(!JSON.stringify(r).includes('portería'), 'el texto de las notas no se copia');
    assert.deepEqual(eliminar.detalle.codigo_orden, { antes: creada.j.codigo_orden });
    assert.deepEqual(eliminar.detalle.estado, { antes: 'confirmada' });
  });

  test('pagos: lo que registra o confirma el personal se anota; el pago que deja un cliente no', async () => {
    n += 1;
    const pedidoWeb = (await cliente.post('/api/order', { detalles: [{ producto_id: prenda, cantidad: 1 }], direccion_envio: 'Calle 1 # 2-3, Bogotá', clave: `clave-bitacora-${n}-pago` })).j.orden_id;
    const antes = (await bitacora('?entidad=pago')).total;
    const pago = await cliente.post('/api/payment', { orden_id: pedidoWeb, metodo_pago: 'Por confirmar' });
    assert.equal(pago.s, 201, pago.texto);
    assert.equal((await bitacora('?entidad=pago')).total, antes, 'el pago del cliente no es una acción del personal');

    const confirmado = await vendedor.put(`/api/payment/${pago.j.pago_id}`, { estado_pago: 'completado', metodo_pago: 'Nequi' });
    assert.equal(confirmado.s, 200, confirmado.texto);
    const r = await bitacora(`?entidad=pago&entidad_id=${pago.j.pago_id}`);
    assert.deepEqual(acciones(r), ['pago.editar']);
    assert.deepEqual(r.registros[0].detalle, { estado_pago: { antes: 'pendiente', despues: 'completado' }, metodo_pago: { antes: 'Por confirmar', despues: 'Nequi' } });

    const otro = (await venta(vendedor)).j.orden_id;
    const propio = await vendedor.post('/api/payment', { orden_id: otro, metodo_pago: 'Efectivo' });
    assert.equal(propio.s, 201, propio.texto);
    const s = await bitacora(`?entidad=pago&entidad_id=${propio.j.pago_id}`);
    assert.deepEqual(acciones(s), ['pago.crear']);
    assert.deepEqual(s.registros[0].detalle.metodo_pago, { despues: 'Efectivo' });
    assert.deepEqual(s.registros[0].detalle.monto, { despues: 20000 });
  });

  test('cuentas: crear, cambiar permisos, desactivar y eliminar se anotan, sin contraseñas', async () => {
    const claveVieja = 'Clave-Secreta-98765';
    const claveNueva = 'Clave-Nueva-54321';
    const nueva = await admin.post('/api/user', { nombre: 'Vera', apellido: 'Luna', correo_electronico: 'vera@prueba.test', contrasena: claveVieja, rol_id: 2, permisos: ['ventas.ver'] });
    assert.equal(nueva.s, 201, nueva.texto);
    const id = nueva.j.usuario_id;
    // Ella misma cambia su contraseña.
    const vera = await srv.entrar({ correo: 'vera@prueba.test', clave: claveVieja });
    assert.equal((await vera.post(`/api/user/${id}`, { Antigua_contrasena: claveVieja, nueva_contrasena: claveNueva })).s, 200);
    // El administrador le cambia los permisos y la desactiva.
    assert.equal((await admin.post(`/api/user/${id}`, { permisos: ['ventas.ver', 'productos.ver'] })).s, 200);
    assert.equal((await admin.post(`/api/user/${id}`, { estado: 'inactivo' })).s, 200);
    assert.equal((await admin.delete(`/api/user/${id}`)).s, 200);

    const r = await bitacora(`?entidad=usuario&entidad_id=${id}`);
    assert.deepEqual(acciones(r), ['usuario.eliminar', 'usuario.editar', 'usuario.editar', 'usuario.editar', 'usuario.crear']);
    const [eliminar, estado, permisos, contrasena, crear] = r.registros;
    assert.match(crear.resumen, /Vera Luna/);
    assert.deepEqual(crear.detalle.rol_id, { despues: 2 });
    assert.deepEqual(crear.detalle.permisos, { despues: ['ventas.ver'] });
    assert.deepEqual(contrasena.detalle, { contrasena: { modificado: true } });
    assert.equal(contrasena.quien, 'Vera Luna', 'quien cambió la contraseña fue ella');
    assert.deepEqual(permisos.detalle, { permisos: { antes: ['ventas.ver'], despues: ['ventas.ver', 'productos.ver'] } });
    assert.equal(permisos.quien, 'Administrador Luminar');
    assert.deepEqual(estado.detalle, { estado: { antes: 'activo', despues: 'inactivo' } });
    assert.deepEqual(eliminar.detalle.rol_id, { antes: 2 });

    // Nada de esto contiene contraseñas, claves cifradas ni el correo de la cuenta.
    const todo = JSON.stringify(await bitacora('?limite=100'));
    for (const secreto of [claveVieja, claveNueva, 'vera@prueba.test']) assert.ok(!todo.includes(secreto), `${secreto} no debería estar en la bitácora`);
    assert.ok(!/\$2[aby]\$/.test(todo), 'ninguna clave cifrada');
  });

  test('cuentas: cambiar el propio nombre no deja huella, cambiar la propia contraseña sí', async () => {
    const yo = cliente.perfil.usuario_id;
    const antes = (await bitacora(`?entidad=usuario&entidad_id=${yo}`)).total;
    assert.equal((await cliente.post(`/api/user/${yo}`, { nombre: 'Camila Renombrada' })).s, 200);
    assert.equal((await bitacora(`?entidad=usuario&entidad_id=${yo}`)).total, antes);
    assert.equal((await cliente.post(`/api/user/${yo}`, { Antigua_contrasena: CUENTAS.cliente.clave, nueva_contrasena: 'Clave-Otra-24680' })).s, 200);
    const r = await bitacora(`?entidad=usuario&entidad_id=${yo}`);
    assert.equal(r.total, antes + 1);
    assert.equal(r.registros[0].usuario_id, yo);
    assert.deepEqual(r.registros[0].detalle, { contrasena: { modificado: true } });
  });

  test('clientes: lo que gestiona el personal se anota sin copiar sus datos personales', async () => {
    const c = await vendedor.post('/api/client', { nombre: 'Rosa', apellido: 'Vélez', correo_electronico: 'rosa@prueba.test', telefono: '3157778899', autoriza_datos: true });
    assert.equal(c.s, 201, c.texto);
    const id = c.j.cliente_id;
    assert.equal((await vendedor.put(`/api/client/${id}`, { telefono: '3209998877', ciudad: 'Cali' })).s, 200);
    assert.equal((await vendedor.delete(`/api/client/${id}`)).s, 200);
    const r = await bitacora(`?entidad=cliente&entidad_id=${id}`);
    assert.deepEqual(acciones(r), ['cliente.eliminar', 'cliente.editar', 'cliente.crear']);
    assert.deepEqual(r.registros[1].detalle, { telefono: { modificado: true }, ciudad: { modificado: true } });
    const texto = JSON.stringify(r);
    for (const dato of ['3157778899', '3209998877', 'rosa@prueba.test', 'Cali']) assert.ok(!texto.includes(dato), `${dato} no debería estar en la bitácora`);
  });

  test('reseñas: borrar una como moderación se anota; que la autora borre la suya no', async () => {
    assert.equal((await venta(vendedor, { estado: 'entregada' })).s, 201, 'para poder opinar hay que haber recibido la prenda');
    const primera = await cliente.post('/api/review', { producto_id: prenda, calificacion: 2, comentario: 'No me gustó' });
    assert.equal(primera.s, 201, primera.texto);
    const antes = (await bitacora('?entidad=resena')).total;
    assert.equal((await cliente.delete(`/api/review/${primera.j.resena_id}`)).s, 200);
    assert.equal((await bitacora('?entidad=resena')).total, antes, 'la autora borra su propia reseña');

    const segunda = await cliente.post('/api/review', { producto_id: prenda, calificacion: 1, comentario: 'Texto ofensivo' });
    assert.equal(segunda.s, 201, segunda.texto);
    assert.equal((await vendedor.delete(`/api/review/${segunda.j.resena_id}`)).s, 200);
    const r = await bitacora(`?entidad=resena&entidad_id=${segunda.j.resena_id}`);
    assert.deepEqual(acciones(r), ['resena.eliminar']);
    assert.equal(r.registros[0].quien, 'Vendedora Prueba');
    assert.deepEqual(r.registros[0].detalle.calificacion, { antes: 1 });
    assert.ok(!JSON.stringify(r).includes('ofensivo'), 'el texto de la reseña no se copia');
  });

  test('se puede filtrar por quién, qué y cuándo, y navegar por páginas', async () => {
    const todo = await bitacora('?limite=100');
    assert.ok(todo.total >= 15, `hay ${todo.total} anotaciones`);
    const p1 = await bitacora('?limite=5&pagina=1');
    const p2 = await bitacora('?limite=5&pagina=2');
    assert.equal(p1.registros.length, 5);
    assert.equal(p1.total, todo.total);
    assert.equal(p1.pagina, 1);
    assert.equal(p2.pagina, 2);
    assert.deepEqual(p1.registros.map((x) => x.bitacora_id), [...p1.registros.map((x) => x.bitacora_id)].sort((a, b) => b - a), 'de la más reciente a la más antigua');
    assert.ok(p2.registros.every((x) => !p1.registros.some((y) => y.bitacora_id === x.bitacora_id)), 'las páginas no se repiten');

    const deLaVendedora = await bitacora(`?usuario_id=${vendedor.perfil.usuario_id}&limite=100`);
    assert.ok(deLaVendedora.registros.length > 0 && deLaVendedora.registros.every((x) => x.usuario_id === vendedor.perfil.usuario_id));
    const soloEditar = await bitacora('?accion=producto.editar&limite=100');
    assert.ok(soloEditar.registros.length > 0 && soloEditar.registros.every((x) => x.accion === 'producto.editar'));

    const dia = hoy();
    assert.equal((await bitacora(`?desde=${dia}&hasta=${dia}&limite=1`)).total, todo.total, 'todo ocurrió hoy, en la hora de Colombia');
    assert.equal((await bitacora('?desde=2020-01-01&hasta=2020-01-31')).total, 0);
    assert.equal((await bitacora('?limite=100000')).limite, 100, 'el límite se recorta');
  });

  test('una consulta con parámetros que no tienen sentido se rechaza', async () => {
    for (const q of ['?entidad=cosas', '?accion=nada', '?usuario_id=abc', '?entidad_id=-1', '?pagina=0', '?limite=0', '?desde=ayer', '?hasta=2026-13-40', '?entidad=a&entidad=b']) {
      const r = await admin.get(`/api/bitacora${q}`);
      assert.equal(r.s, 400, `${q} -> ${r.s} ${r.texto}`);
    }
  });

  test('la bitácora solo se puede leer: ninguna ruta la cambia ni la borra', async () => {
    const antes = (await bitacora()).total;
    for (const [metodo, ruta] of [['POST', '/api/bitacora'], ['PUT', '/api/bitacora/1'], ['DELETE', '/api/bitacora/1'], ['DELETE', '/api/bitacora']]) {
      const r = await admin.f(metodo, ruta, metodo === 'DELETE' ? undefined : {});
      assert.ok([404, 405].includes(r.s), `${metodo} ${ruta} -> ${r.s}`);
    }
    assert.equal((await bitacora()).total, antes);
  });
});

describe('si la bitácora falla', () => {
  let srv; let vendedor;
  before(async () => {
    srv = await crearServidor();
    ({ vendedor } = await srv.cuentas());
  });
  after(() => srv && srv.detener());

  test('la operación del personal sigue adelante y el fallo queda en el registro del servidor', async () => {
    const db = abrir(srv.archivo);
    await db.ejecutar('DROP TABLE Bitacora');
    await db.cerrar();
    const r = await vendedor.post('/api/category', { nombre_categoria: 'Con la bitácora caída' });
    assert.equal(r.s, 201, r.texto);
    assert.match(srv.salida(), /No se pudo anotar en la bitácora/);
  });
});
