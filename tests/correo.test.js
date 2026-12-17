'use strict';
// Correo: confirmar el correo al registrarse y los avisos de cada pedido (al cliente y a la tienda).
// En las pruebas los correos no se envían: salen por la consola del servidor con el formato "[CORREO] a <destino> | asunto | texto".

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearServidor } = require('./ayuda/servidor');
const { abrir } = require('./ayuda/base');
const { escapar } = require('../utils/envios');

const CLAVE = 'Clave-12345';
const fechaSql = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', ' +00:00');

describe('correo', () => {
  let srv; let admin; let categoria; let prenda;
  let n = 0;
  const unico = (base) => { n += 1; return `${base}${n}@prueba.test`; };
  const correosA = (para) => srv.salida().split(/\r?\n/).filter((l) => l.startsWith('[CORREO]') && l.includes(`a ${para} `));
  const tokenDe = (correo) => {
    const linea = correosA(correo).reverse().find((x) => /token=([a-f0-9]+)/.test(x));
    return linea && linea.match(/token=([a-f0-9]+)/)[1];
  };
  const esperarCorreo = async (para, patron) => {
    const limite = Date.now() + 4000;
    while (Date.now() < limite) {
      const l = correosA(para).find((x) => x.includes(patron));
      if (l) return l;
      await new Promise((r) => setTimeout(r, 50));
    }
    return undefined;
  };
  const registrar = (sesion, correo, extra = {}) => sesion.post('/api/user', { nombre: 'Per', apellido: 'Sona', correo_electronico: correo, contrasena: CLAVE, acepta_politicas: true, ...extra });
  const bd = async (consulta, args) => {
    await srv.parar();
    const db = abrir(srv.archivo);
    try { await db.correr(consulta, args); } finally { await db.cerrar(); }
    await srv.reiniciar();
  };

  before(async () => {
    srv = await crearServidor();
    ({ admin } = await srv.cuentas());
    categoria = (await admin.post('/api/category', { nombre_categoria: 'Correos de prueba' })).j.categoria_id;
    prenda = (await admin.post('/api/product', { nombre_producto: '<b>Blusa</b> de correos', categoria_id: categoria, precio: 45000, stock_tallas: { M: 20 } })).j.producto_id;
    // Desde aquí, quien se registra debe confirmar su correo y la tienda recibe un aviso por cada pedido nuevo.
    await srv.reiniciar({ VERIFICAR_CORREO: 'si', CORREO_TIENDA: 'tienda@prueba.test' });
  });
  after(() => srv && srv.detener());

  describe('confirmar el correo al registrarse', () => {
    test('el registro avisa que falta confirmar, no abre sesión y envía el enlace', async () => {
      const correo = unico('verif');
      const a = srv.nueva();
      const reg = await registrar(a, correo);
      assert.equal(reg.s, 201, reg.texto);
      assert.equal(reg.j.verificar, true);
      assert.equal((await a.get('/api/user/yo/permisos')).s, 401);
      assert.ok(await esperarCorreo(correo, 'token='));
      assert.match(tokenDe(correo), /^[a-f0-9]{32,}$/);
    });

    test('mientras no confirme, ingresar da 403 con aviso; con una clave mala sigue siendo 401', async () => {
      const correo = unico('sinconf');
      const a = srv.nueva();
      await registrar(a, correo);
      const sin = await a.entrar({ correo, clave: CLAVE });
      assert.equal(sin.s, 403);
      assert.equal(sin.j.sin_verificar, true);
      assert.equal((await a.entrar({ correo, clave: 'Mala-12345' })).s, 401, 'no revela si falta confirmar');
    });

    test('un token equivocado o que no es texto se rechaza; el correcto sirve una sola vez y deja ingresar', async () => {
      const correo = unico('conf');
      const a = srv.nueva();
      await registrar(a, correo);
      await esperarCorreo(correo, 'token=');
      const token = tokenDe(correo);
      assert.equal((await a.post('/api/user/verificar-correo', { correo_electronico: correo, token: 'a'.repeat(48) })).s, 400);
      assert.equal((await a.post('/api/user/verificar-correo', { correo_electronico: correo, token: { a: 1 } })).s, 400);
      assert.equal((await a.entrar({ correo, clave: CLAVE })).s, 403, 'sigue sin confirmar');
      assert.equal((await a.post('/api/user/verificar-correo', { correo_electronico: correo, token })).s, 200);
      assert.equal((await a.entrar({ correo, clave: CLAVE })).s, 200);
      assert.equal((await a.post('/api/user/verificar-correo', { correo_electronico: correo, token })).s, 400, 'el mismo enlace no se usa dos veces');
    });

    test('con teléfono y dirección, el registro crea la ficha de cliente y el ingreso devuelve la misma', async () => {
      const correo = unico('ficha');
      const f = srv.nueva();
      const reg = await registrar(f, correo, { telefono: '3001234567', direccion: 'Calle 1 # 2-3' });
      assert.equal(reg.s, 201, reg.texto);
      assert.ok(Number.isInteger(reg.j.cliente_id));
      assert.ok(!JSON.stringify(reg.j).includes('verificacion_hash'), 'la respuesta no deja ver el cifrado del enlace');
      await esperarCorreo(correo, 'token=');
      await f.post('/api/user/verificar-correo', { correo_electronico: correo, token: tokenDe(correo) });
      const ingreso = await f.entrar({ correo, clave: CLAVE });
      assert.equal(ingreso.j.cliente_id, reg.j.cliente_id);
      const ficha = (await f.get(`/api/client/${reg.j.cliente_id}`)).j;
      assert.equal(ficha.telefono, '3001234567');
      assert.equal(ficha.direccion, 'Calle 1 # 2-3');
      assert.ok(!JSON.stringify((await admin.get('/api/user')).j).includes('verificacion_hash'), 'la lista de usuarios tampoco');
    });

    test('reenviar el enlace da otro y el viejo deja de valer; a un correo que no existe se responde igual', async () => {
      const correo = unico('reenv');
      const b = srv.nueva();
      await registrar(b, correo);
      await esperarCorreo(correo, 'token=');
      const viejo = tokenDe(correo);
      assert.equal((await b.post('/api/user/reenviar-verificacion', { correo_electronico: correo })).s, 200);
      assert.equal((await b.post('/api/user/reenviar-verificacion', { correo_electronico: unico('nadie') })).s, 200);
      const limite = Date.now() + 4000;
      while (tokenDe(correo) === viejo && Date.now() < limite) await new Promise((r) => setTimeout(r, 50));
      const nuevo = tokenDe(correo);
      assert.notEqual(nuevo, viejo);
      assert.equal((await b.post('/api/user/verificar-correo', { correo_electronico: correo, token: viejo })).s, 400);
      assert.equal((await b.post('/api/user/verificar-correo', { correo_electronico: correo, token: nuevo })).s, 200);
    });

    test('un enlace vencido se rechaza', async () => {
      const correo = unico('venc');
      const b = srv.nueva();
      await registrar(b, correo);
      await esperarCorreo(correo, 'token=');
      const token = tokenDe(correo);
      await bd('UPDATE Usuarios SET verificacion_vence = ? WHERE correo_electronico = ?', [fechaSql(Date.now() - 3600e3), correo]);
      assert.equal((await b.post('/api/user/verificar-correo', { correo_electronico: correo, token })).s, 400);
    });

    test('el token no se guarda en claro', async () => {
      const correo = unico('hash');
      await registrar(srv.nueva(), correo);
      await esperarCorreo(correo, 'token=');
      const token = tokenDe(correo);
      const db = abrir(srv.archivo);
      try {
        const [fila] = await db.todas('SELECT verificacion_hash FROM Usuarios WHERE correo_electronico = ?', [correo]);
        assert.ok(fila.verificacion_hash);
        assert.ok(!fila.verificacion_hash.includes(token));
      } finally { await db.cerrar(); }
    });

    test('las cuentas que crea el administrador entran sin confirmar nada', async () => {
      const correo = unico('poradmin');
      const adm = await srv.entrar({ correo: 'admin@prueba.test', clave: 'Clave-Admin-12345' });
      const r = await adm.post('/api/user', { nombre: 'Po', apellido: 'Radmin', correo_electronico: correo, contrasena: CLAVE, rol_id: 2 });
      assert.equal(r.s, 201, r.texto);
      assert.equal((await srv.nueva().entrar({ correo, clave: CLAVE })).s, 200);
    });
  });

  describe('correos de los pedidos', () => {
    let cli; let correo; let clienteId; let pedido;
    const pedir = (cantidad = 1) => {
      n += 1;
      return cli.post('/api/order', { direccion_envio: 'Calle 10 # 20-30 Bogotá', clave: `clave-correo-${n}-prueba`, detalles: [{ producto_id: prenda, cantidad, talla: 'M' }] });
    };

    before(async () => {
      correo = unico('pedido');
      cli = srv.nueva();
      await registrar(cli, correo);
      await esperarCorreo(correo, 'token=');
      await cli.post('/api/user/verificar-correo', { correo_electronico: correo, token: tokenDe(correo) });
      assert.equal((await cli.entrar({ correo, clave: CLAVE })).s, 200);
      clienteId = (await cli.post('/api/client', { nombre: 'Pe', apellido: 'Dido', correo_electronico: correo })).j.cliente_id;
      pedido = (await pedir(2)).j;
    });

    test('el cliente recibe "Recibimos tu pedido" con el código del pedido', async () => {
      const aviso = await esperarCorreo(correo, 'Recibimos tu pedido');
      assert.ok(aviso, correosA(correo).join('\n'));
      assert.ok(aviso.includes(pedido.codigo_orden));
    });

    test('la tienda recibe el aviso de pedido nuevo', async () => {
      assert.ok(await esperarCorreo('tienda@prueba.test', 'Pedido nuevo'));
    });

    test('lo que escribe la gente se escapa en el HTML de los correos', () => {
      assert.equal(escapar('<b>x</b> & "y"'), '&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;');
    });

    test('cada cambio de estado avisa al cliente', async () => {
      for (const [estado, asunto] of [['confirmada', 'Confirmamos tu pedido'], ['enviada', 'va en camino'], ['entregada', 'Entregamos tu pedido']]) {
        assert.equal((await admin.put(`/api/order/${pedido.orden_id}`, { estado })).s, 200);
        assert.ok(await esperarCorreo(correo, asunto), `${estado}: ${asunto}`);
      }
    });

    test('al cancelar avisa con el código del pedido cancelado, y cambiar solo una nota no manda correo', async () => {
      const o2 = (await pedir()).j;
      await admin.put(`/api/order/${o2.orden_id}`, { estado: 'cancelada' });
      const aviso = await esperarCorreo(correo, 'Cancelamos tu pedido');
      assert.ok(aviso && aviso.includes(o2.codigo_orden));
      const antes = correosA(correo).length;
      await admin.put(`/api/order/${o2.orden_id}`, { notas: 'solo una nota' });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(correosA(correo).length, antes);
    });

    test('una venta de mostrador no avisa "pedido nuevo" a la tienda', async () => {
      const avisos = () => correosA('tienda@prueba.test').filter((l) => l.includes('Pedido nuevo')).length;
      const antes = avisos();
      assert.ok(antes >= 1, 'los pedidos de clientes sí avisan');
      const venta = await admin.post('/api/order', { cliente_id: clienteId, estado: 'entregada', clave: 'clave-correo-mostrador', detalles: [{ producto_id: prenda, cantidad: 1, talla: 'M' }] });
      assert.equal(venta.s, 201, venta.texto);
      // Un pedido de cliente justo después sí avisa: así se sabe que se esperó lo suficiente para ver el correo de la venta, si lo hubiera.
      await pedir();
      assert.ok(await esperarCorreo('tienda@prueba.test', 'Pedido nuevo'));
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(avisos(), antes + 1, 'solo el pedido del cliente avisó, no la venta de mostrador');
    });

    test('si el plazo de pago vence, el cliente recibe el aviso por falta de pago', async () => {
      const o3 = (await pedir()).j;
      await bd('UPDATE Ordenes SET vence_en = ? WHERE orden_id = ?', [fechaSql(Date.now() - 3600e3), o3.orden_id]);
      assert.ok(await esperarCorreo(correo, 'falta de pago'), correosA(correo).join('\n'));
    });
  });
});
