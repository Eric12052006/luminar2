'use strict';
// Qué fotos ve la tienda al elegir un color (public/js/tienda-ui.js, el mismo archivo que usan el detalle, el carrito y la lista).
// El archivo es de navegador: se carga en una "ventana" de mentira solo para probar estas funciones.

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

describe('fotos de la tienda según el color elegido', () => {
  let T;
  before(() => {
    const ventana = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'tienda-ui.js'), 'utf8'), { window: ventana, document: {}, Intl, Number, String, Array, Object, JSON, Math });
    T = ventana.Tienda;
  });

  const prenda = (fotos, extra = {}) => ({ imagenes: fotos[0] ? fotos[0].ruta : null, Fotos: fotos.map((f, i) => ({ foto_id: i + 1, orden: i, ...f })), ...extra });
  // Las listas nacen en otra "ventana" (vm): se copian a este mundo para poder compararlas con deepEqual.
  const rutas = (lista) => Array.from(lista, (f) => f.ruta);

  test('al elegir un color se ve solo la foto de ese color, sin las de otros colores ni las que sirven para todos', () => {
    const p = prenda([{ ruta: '/a', color: 'Rosa' }, { ruta: '/b', color: 'Negro' }, { ruta: '/c', color: null }]);
    assert.deepEqual(rutas(T.fotosParaColor(p, 'Negro')), ['/b']);
    assert.deepEqual(rutas(T.fotosParaColor(p, 'Rosa')), ['/a']);
  });

  test('una prenda de antes con dos fotos del mismo color muestra solo la primera', () => {
    const p = prenda([{ ruta: '/a', color: 'Rosa' }, { ruta: '/b', color: 'Negro' }, { ruta: '/d', color: 'Negro' }]);
    assert.deepEqual(rutas(T.fotosParaColor(p, 'Negro')), ['/b']);
    assert.deepEqual(rutas(T.fotosParaColor(prenda([{ ruta: '/x', color: 'negro' }, { ruta: '/y', color: 'Negro' }]), 'NEGRO')), ['/x']);
  });

  test('el color se compara sin distinguir mayúsculas', () => {
    const p = prenda([{ ruta: '/a', color: 'Rosa' }, { ruta: '/b', color: 'Negro' }]);
    assert.deepEqual(rutas(T.fotosParaColor(p, 'negro')), ['/b']);
  });

  test('un color sin fotos propias muestra las de todos los colores; si no hay, todas las que tenga la prenda', () => {
    const conGenerales = prenda([{ ruta: '/a', color: 'Rosa' }, { ruta: '/b', color: null }]);
    assert.deepEqual(rutas(T.fotosParaColor(conGenerales, 'Verde')), ['/b']);
    const soloDeColor = prenda([{ ruta: '/a', color: 'Rosa' }, { ruta: '/b', color: 'Negro' }]);
    assert.deepEqual(rutas(T.fotosParaColor(soloDeColor, 'Verde')), ['/a', '/b']);
    assert.deepEqual(rutas(T.fotosParaColor(soloDeColor, '')), ['/a', '/b'], 'sin color elegido se ven todas');
  });

  test('las fotos salen en el orden de la prenda aunque lleguen desordenadas', () => {
    const p = { Fotos: [{ foto_id: 3, orden: 2, ruta: '/c' }, { foto_id: 1, orden: 0, ruta: '/a' }, { foto_id: 2, orden: 1, ruta: '/b' }] };
    assert.deepEqual(rutas(T.fotosDe(p)), ['/a', '/b', '/c']);
  });

  test('una prenda sin filas de fotos usa su foto principal, o la lista antigua guardada como texto', () => {
    assert.deepEqual(rutas(T.fotosDe({ imagenes: '/images/x.svg', Fotos: [] })), ['/images/x.svg']);
    assert.deepEqual(rutas(T.fotosDe({ imagenes: '/images/x.svg' })), ['/images/x.svg']);
    assert.deepEqual(rutas(T.fotosDe({ imagenes: '["/a","/b"]' })), ['/a', '/b']);
    assert.deepEqual(rutas(T.fotosDe({ imagenes: '[roto' })), []);
    assert.deepEqual(rutas(T.fotosDe({ imagenes: null, Fotos: [] })), []);
    assert.deepEqual(rutas(T.fotosDe(null)), []);
  });

  test('fotoParaColor da la primera foto que se ve con ese color, o vacío si la prenda no tiene fotos', () => {
    const p = prenda([{ ruta: '/a', color: 'Rosa' }, { ruta: '/b', color: 'Negro' }]);
    assert.equal(T.fotoParaColor(p, 'Negro'), '/b');
    assert.equal(T.fotoParaColor(p, 'Rosa'), '/a');
    assert.equal(T.fotoParaColor({ imagenes: null, Fotos: [] }, 'Rosa'), '');
    assert.equal(T.fotoParaColor(null, 'Rosa'), '');
  });
});
