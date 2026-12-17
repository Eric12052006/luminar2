'use strict';
// Pedidos sin pagar: el pedido de un cliente aparta el stock solo por un plazo. Pasado el plazo y sin un pago completado,
// el pedido se cancela solo y las prendas vuelven a su talla. Los pedidos confirmados o ya pagados no se tocan.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');

const sqliteFecha = (date) => date.toISOString().replace('T', ' ').replace('Z', ' +00:00');

describe('pedidos que vencen sin pago', () => {
  let srv; let admin; let cliente; let prenda; let ayuda;
  let A; let B; let C; let D; let mostrador;
  let n = 0;
  const leer = async () => (await srv.nueva().get(`/api/product/${prenda}`)).j;
  const pedir = async (cantidad, talla) => {
    n += 1;
    const r = await cliente.post('/api/order', { direccion_envio: 'Calle 10 # 20-30 Bogotá', clave: `clave-vence-${n}-prueba`, detalles: [{ producto_id: prenda, cantidad, talla }] });
    assert.equal(r.s, 201, r.texto);
    return r.j;
  };
  const pedido = async (o) => (await admin.get(`/api/order/${o.orden_id}`)).j;

  before(async () => {
    srv = await crearServidor();
    ({ admin, cliente } = await srv.cuentas());
    const categoria = (await admin.post('/api/category', { nombre_categoria: 'Vencimiento de prueba' })).j.categoria_id;
    prenda = (await admin.post('/api/product', { nombre_producto: 'Prenda que vence', categoria_id: categoria, precio: 10000, stock_tallas: { S: 6, M: 6 } })).j.producto_id;
    A = await pedir(1, 'S');
    B = await pedir(1, 'S');
    C = await pedir(1, 'M');
    D = await pedir(2, 'M');
    const clienteId = (await admin.get('/api/client')).j[0].cliente_id;
    mostrador = (await admin.post('/api/order', { cliente_id: clienteId, clave: 'clave-vence-mostrador', detalles: [{ producto_id: prenda, cantidad: 1, talla: 'M' }] })).j;
    // B ya tiene un pago completado; C la confirma el personal; D solo tiene el pago "Por confirmar" que deja el carrito.
    assert.equal((await admin.put(`/api/order/${C.orden_id}`, { estado: 'confirmada' })).s, 200);
    assert.equal((await admin.post('/api/payment', { orden_id: B.orden_id, metodo_pago: 'Transferencia', estado_pago: 'completado' })).s, 201);
    assert.equal((await cliente.post('/api/payment', { orden_id: D.orden_id, metodo_pago: 'Por confirmar' })).s, 201);
  });
  after(() => srv && srv.detener());

  test('el pedido del cliente trae su límite de pago (unas 48 horas); el de mostrador no vence', async () => {
    const horas = (new Date(A.vence_en) - Date.now()) / 3600e3;
    assert.ok(horas > 47 && horas < 49, `vence en ${horas} horas`);
    assert.ok(mostrador.vence_en === null || mostrador.vence_en === undefined, String(mostrador.vence_en));
  });

  test('confirmar el pedido lo deja de vencer', async () => {
    assert.equal((await pedido(C)).vence_en, null);
  });

  describe('cuando se pasa el plazo', () => {
    before(async () => {
      assert.deepEqual((await leer()).Variantes.map((v) => [v.talla, v.stock]).sort(), [['M', 2], ['S', 4]], 'antes: S 4 y M 2');
      await srv.parar();
      ayuda = abrir(srv.archivo);
      const ayer = sqliteFecha(new Date(Date.now() - 24 * 3600e3));
      for (const o of [A, B, C, D]) await ayuda.correr('UPDATE Ordenes SET vence_en = ? WHERE orden_id = ?', [ayer, o.orden_id]);
      await ayuda.cerrar();
      await srv.reiniciar();
      await srv.esperarSalida(/Pedidos vencidos y cancelados: 2/);
    });

    test('se cancelan los pedidos sin pago (A y D) y el motivo queda en sus notas', async () => {
      const a = await pedido(A);
      assert.equal(a.estado, 'cancelada');
      assert.match(a.notas || '', /plazo|pago/i);
      assert.equal((await pedido(D)).estado, 'cancelada');
    });

    test('el pedido con un pago completado (B) y el confirmado (C) siguen como estaban', async () => {
      assert.equal((await pedido(B)).estado, 'pendiente');
      assert.equal((await pedido(C)).estado, 'confirmada');
    });

    test('el pago "Por confirmar" del pedido cancelado queda fallido', async () => {
      const pagos = (await admin.get('/api/payment')).j.filter((x) => x.orden_id === D.orden_id);
      assert.deepEqual(pagos.map((x) => x.estado_pago), ['fallido']);
    });

    test('las unidades vuelven a su talla: S pasa de 4 a 5 y M de 2 a 4', async () => {
      const p = await leer();
      assert.equal(p.Variantes.find((v) => v.talla === 'S').stock, 5);
      assert.equal(p.Variantes.find((v) => v.talla === 'M').stock, 4);
    });

    test('un segundo arranque no encuentra más pedidos por vencer', async () => {
      await srv.reiniciar();
      await srv.esperarSalida(/Luminar listo/);
      assert.equal((await pedido(A)).estado, 'cancelada');
      const p = await leer();
      assert.equal(p.Variantes.find((v) => v.talla === 'S').stock, 5, 'no se devuelve dos veces');
    });
  });
});
