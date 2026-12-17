'use strict';
// Fechas en la hora de Colombia: el servidor puede estar en cualquier zona (Railway usa UTC) y el navegador de quien
// abre el panel también, pero un "día" de la tienda empieza a medianoche en Bogotá. El mismo archivo
// (public/js/fechas.js) lo usan el servidor y las pantallas, y no depende de la zona del equipo.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  ZONA, diaLocal, diaDe, mesLocal, sumarMeses, mesesEntre, etiquetaMes, inicioDelDia, diaSiguiente, esFechaValida, rangoDeDias, enRango, mesesDelRango, formatear, hoy,
} = require('../utils/fechas');

const RAIZ = path.join(__dirname, '..');
const RUTA_FECHAS = path.join(RAIZ, 'public', 'js', 'fechas.js');

describe('día de la tienda (America/Bogota)', () => {
  test('la zona de la tienda es la de Colombia', () => {
    assert.equal(ZONA, 'America/Bogota');
  });

  test('a las 10:30 p. m. en Bogotá todavía es el día anterior en UTC... y al revés', () => {
    assert.equal(diaLocal(new Date('2026-12-17T03:30:00Z')), '2026-12-16'); // 10:30 p. m. del 16 en Bogotá
    assert.equal(diaLocal(new Date('2026-12-17T04:59:59Z')), '2026-12-16');
    assert.equal(diaLocal(new Date('2026-12-17T05:00:00Z')), '2026-12-17'); // medianoche en Bogotá
    assert.equal(diaLocal(new Date('2026-12-31T23:30:00Z')), '2026-12-31');
  });

  test('inicioDelDia devuelve el instante en que empieza ese día en Bogotá', () => {
    assert.equal(inicioDelDia('2026-12-17').toISOString(), '2026-12-17T05:00:00.000Z');
    assert.equal(inicioDelDia('2027-01-01').toISOString(), '2027-01-01T05:00:00.000Z');
  });

  test('respeta otras zonas, incluido el cambio de hora', () => {
    assert.equal(inicioDelDia('2026-12-17', 'UTC').toISOString(), '2026-12-17T00:00:00.000Z');
    assert.equal(inicioDelDia('2026-03-08', 'America/New_York').toISOString(), '2026-03-08T05:00:00.000Z'); // antes del cambio
    assert.equal(inicioDelDia('2026-03-09', 'America/New_York').toISOString(), '2026-03-09T04:00:00.000Z'); // después
    assert.equal(diaLocal(new Date('2026-03-09T03:30:00Z'), 'America/New_York'), '2026-03-08');
  });

  test('diaSiguiente suma un día de calendario (fin de mes, de año y bisiesto)', () => {
    assert.equal(diaSiguiente('2026-12-17'), '2026-12-18');
    assert.equal(diaSiguiente('2026-12-31'), '2027-01-01');
    assert.equal(diaSiguiente('2028-02-28'), '2028-02-29');
    assert.equal(diaSiguiente('2027-02-28'), '2027-03-01');
  });

  test('esFechaValida solo acepta AAAA-MM-DD reales', () => {
    for (const bien of ['2026-12-17', '2028-02-29', '2000-01-01']) assert.equal(esFechaValida(bien), true, bien);
    for (const mal of ['2026-02-30', '2027-02-29', '17/12/2026', '2026-1-5', '', null, undefined, 20261217, '2026-13-01', '2026-12-17T00:00:00Z', ' 2026-12-17']) {
      assert.equal(esFechaValida(mal), false, String(mal));
    }
  });

  test('rangoDeDias cubre los días completos: desde incluido, hasta excluido (inicio del día siguiente)', () => {
    const r = rangoDeDias('2026-12-01', '2026-12-31');
    assert.equal(r.desde.toISOString(), '2026-12-01T05:00:00.000Z');
    assert.equal(r.hasta.toISOString(), '2027-01-01T05:00:00.000Z');
    assert.deepEqual(rangoDeDias(undefined, undefined), { desde: null, hasta: null });
    assert.equal(rangoDeDias('2026-12-01', undefined).hasta, null);
    assert.equal(rangoDeDias(undefined, '2026-12-01').desde, null);
  });

  test('hoy coincide con el día local de este instante', () => {
    assert.equal(hoy(), diaLocal(new Date()));
  });
});

describe('día de una fecha que viene de la base o de una pantalla', () => {
  test('diaDe da el día de Bogotá y vacío si no es una fecha', () => {
    assert.equal(diaDe('2026-12-18T01:30:00.000Z'), '2026-12-17'); // 8:30 p. m. del 17 en Bogotá
    assert.equal(diaDe(new Date('2026-12-18T05:00:00Z')), '2026-12-18');
    for (const mal of [undefined, null, '', 'nada']) assert.equal(diaDe(mal), '', String(mal));
  });
});

describe('meses de la tienda', () => {
  test('mesLocal cuenta el mes en Bogotá, no en UTC', () => {
    assert.equal(mesLocal(new Date('2027-01-01T04:59:59Z')), '2026-12'); // 11:59 p. m. del 31 de diciembre en Bogotá
    assert.equal(mesLocal(new Date('2027-01-01T05:00:00Z')), '2027-01');
    assert.equal(mesLocal(new Date('2026-12-15T12:00:00Z')), '2026-12');
  });

  test('sumarMeses cruza años hacia adelante y hacia atrás', () => {
    assert.equal(sumarMeses('2026-12', 1), '2027-01');
    assert.equal(sumarMeses('2026-01', -1), '2025-12');
    assert.equal(sumarMeses('2026-12', -11), '2026-01');
    assert.equal(sumarMeses('2026-03', 24), '2028-03');
    assert.equal(sumarMeses('2026-03', 0), '2026-03');
  });

  test('mesesEntre lista los dos extremos y no pasa del máximo', () => {
    assert.deepEqual(mesesEntre('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
    assert.deepEqual(mesesEntre('2026-12', '2026-12'), ['2026-12']);
    assert.deepEqual(mesesEntre('2027-02', '2026-11'), []);
    assert.equal(mesesEntre('2000-01', '2026-12', 60).length, 60);
  });

  test('etiquetaMes da el nombre corto del mes, con o sin año', () => {
    assert.match(etiquetaMes('2026-12'), /dic.*26/i);
    assert.match(etiquetaMes('2026-12', false), /^dic/i);
    assert.doesNotMatch(etiquetaMes('2026-12', false), /26/);
    assert.match(etiquetaMes('2027-01'), /ene.*27/i, 'enero de 2027, no diciembre de 2026 por una zona horaria');
  });
});

describe('rangos de días de las pantallas', () => {
  test('enRango incluye los dos días y mira el día en Bogotá', () => {
    // 8:30 p. m. del 17 en Bogotá es la 1:30 a. m. del 18 en UTC.
    assert.equal(enRango('2026-12-18T01:30:00Z', '2026-12-17', '2026-12-17'), true);
    assert.equal(enRango('2026-12-18T05:00:00Z', '2026-12-17', '2026-12-17'), false);
    assert.equal(enRango('2026-12-17T04:59:59Z', '2026-12-17', '2026-12-17'), false);
    assert.equal(enRango('2026-12-17T05:00:00Z', '2026-12-17', '2026-12-17'), true);
  });

  test('enRango sin límite deja pasar todo y una fecha rota no entra', () => {
    assert.equal(enRango('2026-12-17T10:00:00Z', '', ''), true);
    assert.equal(enRango('2026-12-17T10:00:00Z', '2026-12-18', ''), false);
    assert.equal(enRango('2026-12-17T10:00:00Z', '', '2026-12-16'), false);
    assert.equal(enRango('no es una fecha', '2026-12-01', ''), false);
    assert.equal(enRango(undefined, '', ''), false);
  });

  test('mesesDelRango parte de "desde" o, si no hay, de la primera venta, y termina en "hasta" o este mes', () => {
    assert.deepEqual(mesesDelRango('2026-10-15', '2026-12-02').map((m) => m.clave), ['2026-10', '2026-11', '2026-12']);
    const primera = new Date('2026-09-20T15:00:00Z').getTime();
    assert.deepEqual(mesesDelRango('', '2026-11-30', primera).map((m) => m.clave), ['2026-09', '2026-10', '2026-11']);
    const ahora = mesesDelRango('', '', undefined);
    assert.deepEqual(ahora.map((m) => m.clave), [mesLocal(new Date())]);
    assert.ok(mesesDelRango('2000-01-01', '', undefined).length <= 60);
    assert.deepEqual(Object.keys(mesesDelRango('2026-12-01', '2026-12-31')[0]).sort(), ['clave', 'etiqueta', 'valor']);
  });
});

describe('mostrar fechas', () => {
  test('formatear escribe la hora de Bogotá', () => {
    const numerico = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    assert.match(formatear('2026-12-18T01:30:00Z', numerico), /17\/12\/2026.*20:30/);
    assert.match(formatear('2026-12-18T05:00:00Z', numerico), /18\/12\/2026.*00:00/);
  });

  test('una fecha rota se muestra como un guion, no como un error', () => {
    assert.equal(formatear('nada', { day: 'numeric' }), '—');
    assert.equal(formatear(null, { day: 'numeric' }), '—');
    assert.equal(formatear('', { day: 'numeric' }), '—');
  });
});

describe('no depende de la zona del equipo', () => {
  // El mismo código, con el reloj del equipo en otros países: todos deben dar lo mismo que Bogotá.
  const programa = `
    const F = require(${JSON.stringify(RUTA_FECHAS)});
    const noche = new Date('2026-12-18T01:30:00Z');   // 8:30 p. m. del 17 en Bogotá
    const finDeAnio = new Date('2027-01-01T04:59:59Z'); // 11:59 p. m. del 31 de diciembre en Bogotá
    const numerico = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    console.log(JSON.stringify({
      dia: F.diaLocal(noche), mes: F.mesLocal(finDeAnio), inicio: F.inicioDelDia('2026-12-17').toISOString(),
      dentro: F.enRango(noche, '2026-12-17', '2026-12-17'), fuera: F.enRango(finDeAnio, '2027-01-01', ''),
      meses: F.mesesDelRango('2026-11-30', '2027-01-02').map((m) => m.clave), texto: F.formatear(noche, numerico),
    }));`;
  const esperado = {
    dia: '2026-12-17', mes: '2026-12', inicio: '2026-12-17T05:00:00.000Z', dentro: true, fuera: false,
    meses: ['2026-11', '2026-12', '2027-01'],
  };

  for (const zona of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Pacific/Kiritimati', 'America/Bogota']) {
    test(`con el equipo en ${zona}`, () => {
      const r = spawnSync(process.execPath, ['-e', programa], { env: { ...process.env, TZ: zona }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const { texto, ...resto } = JSON.parse(r.stdout);
      assert.deepEqual(resto, esperado);
      assert.match(texto, /17\/12\/2026.*20:30/);
    });
  }
});

describe('las pantallas usan la hora de Colombia', () => {
  const pantallas = fs.readdirSync(path.join(RAIZ, 'views'), { recursive: true })
    .filter((f) => f.endsWith('.html')).map((f) => ({ nombre: `views/${f.replace(/\\/g, '/')}`, texto: fs.readFileSync(path.join(RAIZ, 'views', f), 'utf8') }));
  const revisadas = [...pantallas, { nombre: 'public/js/shell.js', texto: fs.readFileSync(path.join(RAIZ, 'public', 'js', 'shell.js'), 'utf8') }];

  test('cada pantalla que usa shell.js o Fechas carga fechas.js antes', () => {
    for (const p of pantallas) {
      const usaShell = p.texto.includes('/js/shell.js');
      const usaFechas = /\bFechas\./.test(p.texto);
      if (!usaShell && !usaFechas) continue;
      const aviso = p.texto.indexOf('/js/fechas.js');
      assert.ok(aviso >= 0, `${p.nombre} usa fechas pero no carga /js/fechas.js`);
      const primerUso = usaShell ? p.texto.indexOf('/js/shell.js') : p.texto.search(/\bFechas\./);
      assert.ok(aviso < primerUso, `${p.nombre}: /js/fechas.js debe cargarse antes de su primer uso`);
    }
  });

  test('ninguna pantalla calcula días o meses con la zona del navegador', () => {
    const prohibidos = [
      [/\.(getFullYear|getMonth|getDate|getDay|getHours|getMinutes)\(/, 'usa la zona del navegador: usa Fechas.diaLocal o Fechas.mesLocal'],
      [/toISOString\(\)\.slice\(0, ?10\)/, 'toma la fecha en UTC: usa Fechas.diaLocal'],
      [/new Date\([^)]*T00:00:00/, 'arma el inicio del día con la zona del navegador: compara con Fechas.enRango'],
    ];
    for (const p of revisadas) {
      for (const [patron, motivo] of prohibidos) {
        const m = patron.exec(p.texto);
        assert.equal(m, null, `${p.nombre} ${motivo}: «${m && m[0]}»`);
      }
    }
  });

  test('ningún texto de fecha se escribe con la zona del navegador', () => {
    for (const p of revisadas) {
      const patron = /\.toLocale(?:Date|Time)?String\(/g;
      let m;
      while ((m = patron.exec(p.texto))) {
        const llamada = p.texto.slice(m.index, m.index + 260);
        assert.ok(llamada.includes('timeZone'), `${p.nombre}: ${llamada.slice(0, 80).replace(/\s+/g, ' ')}… no indica la zona (usa Fechas.formatear)`);
      }
    }
  });
});
