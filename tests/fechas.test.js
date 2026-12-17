'use strict';
// Fechas en la hora de Colombia: el servidor puede estar en cualquier zona (Railway usa UTC), pero un "día" de la tienda
// empieza a medianoche en Bogotá. Estas funciones no dependen de la zona del servidor.

delete process.env.ZONA_HORARIA; // las pruebas fijan la zona de Colombia
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { diaLocal, inicioDelDia, diaSiguiente, esFechaValida, rangoDeDias, hoy, zonaValida, ZONA_POR_DEFECTO } = require('../utils/fechas');

describe('día de la tienda (America/Bogota)', () => {
  test('la zona por defecto es la de Colombia', () => {
    assert.equal(ZONA_POR_DEFECTO, 'America/Bogota');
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

  test('una zona inválida se detecta', () => {
    assert.equal(zonaValida('America/Bogota'), true);
    assert.equal(zonaValida('UTC'), true);
    assert.equal(zonaValida('Marte/Olympus'), false);
    assert.equal(zonaValida(''), false);
  });
});
