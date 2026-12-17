// Fechas en la hora de la tienda (Colombia). Este mismo archivo lo usan el servidor (utils/fechas.js) y las pantallas
// del navegador (<script src="/js/fechas.js">), así un día o un mes se cuenta igual en los dos lados.
//
// El servidor puede estar en cualquier zona (Railway usa UTC) y el navegador de quien abre el panel también, pero un
// "día" de la tienda empieza a medianoche en Bogotá. Nada de aquí usa la zona del equipo ni cambia process.env.TZ:
// todo se calcula con Intl y la zona de la tienda.
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.Fechas = fabrica();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ZONA = 'America/Bogota';

  // Armar un formateador cuesta; se reutiliza uno por zona.
  const formatos = new Map();
  function partes(fecha, zona) {
    if (!formatos.has(zona)) {
      formatos.set(zona, new Intl.DateTimeFormat('en-CA', {
        timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      }));
    }
    const p = {};
    for (const parte of formatos.get(zona).formatToParts(fecha)) if (parte.type !== 'literal') p[parte.type] = Number(parte.value);
    return p;
  }

  const dos = (n) => String(n).padStart(2, '0');

  // El día (AAAA-MM-DD) que es en la tienda en ese instante.
  function diaLocal(fecha, zona = ZONA) {
    const p = partes(fecha, zona);
    return `${String(p.year).padStart(4, '0')}-${dos(p.month)}-${dos(p.day)}`;
  }

  // El día (AAAA-MM-DD) de una fecha que viene de la base o de una pantalla; vacío si no es una fecha.
  function diaDe(valor, zona = ZONA) {
    if (valor === undefined || valor === null || valor === '') return '';
    const f = valor instanceof Date ? valor : new Date(valor);
    return Number.isNaN(f.getTime()) ? '' : diaLocal(f, zona);
  }

  // El mes (AAAA-MM) que es en la tienda en ese instante.
  const mesLocal = (fecha, zona = ZONA) => diaLocal(fecha, zona).slice(0, 7);

  // Suma (o resta) meses a un AAAA-MM.
  function sumarMeses(mes, n) {
    const [a, m] = mes.split('-').map(Number);
    const total = a * 12 + (m - 1) + n;
    return `${String(Math.floor(total / 12)).padStart(4, '0')}-${dos((total % 12) + 1)}`;
  }

  // Todos los meses (AAAA-MM) desde uno hasta otro, ambos incluidos, hasta un máximo (para no desbordar un gráfico).
  function mesesEntre(desde, hasta, max = 60) {
    const lista = [];
    for (let m = desde; m <= hasta && lista.length < max; m = sumarMeses(m, 1)) lista.push(m);
    return lista;
  }

  // "dic. 26" (o solo "dic."). El mes se arma al mediodía UTC del día 15 para que ninguna zona lo mueva de mes.
  function etiquetaMes(mes, conAnio = true) {
    const [a, m] = mes.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, 15, 12)).toLocaleDateString('es-CO', conAnio ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { month: 'short', timeZone: 'UTC' });
  }

  // Milisegundos de diferencia entre la hora de la pared en la zona y UTC, en ese instante.
  function desfase(fecha, zona) {
    const p = partes(fecha, zona);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(fecha.getTime() / 1000) * 1000;
  }

  // El instante en que empieza ese día (AAAA-MM-DD) en la zona. Se calcula dos veces por si el cambio de hora cae en medio.
  function inicioDelDia(texto, zona = ZONA) {
    const [a, m, d] = texto.split('-').map(Number);
    const nominal = Date.UTC(a, m - 1, d, 0, 0, 0);
    const primero = nominal - desfase(new Date(nominal), zona);
    return new Date(nominal - desfase(new Date(primero), zona));
  }

  // Suma un día de calendario a un AAAA-MM-DD.
  function diaSiguiente(texto) {
    const [a, m, d] = texto.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
  }

  // Solo AAAA-MM-DD de verdad (no 2026-02-30, ni fechas con hora).
  function esFechaValida(texto) {
    if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
    const [a, m, d] = texto.split('-').map(Number);
    if (a < 1900 || a > 2999) return false;
    const f = new Date(Date.UTC(a, m - 1, d));
    return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
  }

  // Para filtrar en la base por días completos: "desde" se incluye y "hasta" se deja fuera (es el inicio del día siguiente al indicado).
  function rangoDeDias(desde, hasta, zona = ZONA) {
    return {
      desde: desde ? inicioDelDia(desde, zona) : null,
      hasta: hasta ? inicioDelDia(diaSiguiente(hasta), zona) : null,
    };
  }

  // Para filtrar en una pantalla: ¿esa fecha cae entre "desde" y "hasta" (días AAAA-MM-DD, los dos incluidos; vacío = sin límite)?
  function enRango(valor, desde, hasta, zona = ZONA) {
    const dia = diaDe(valor, zona);
    if (!dia) return false;
    return (!desde || dia >= desde) && (!hasta || dia <= hasta);
  }

  // Los meses de un reporte, listos para sumar valores: desde el mes de "desde" (o del primer dato, o este mes) hasta el de "hasta" (o este mes).
  function mesesDelRango(desde, hasta, primerInstante, max = 60, zona = ZONA) {
    const inicio = desde ? desde.slice(0, 7) : mesLocal(primerInstante === undefined || primerInstante === null ? new Date() : new Date(primerInstante), zona);
    const fin = hasta ? hasta.slice(0, 7) : mesLocal(new Date(), zona);
    return mesesEntre(inicio, fin, max).map((clave) => ({ clave, etiqueta: etiquetaMes(clave), valor: 0 }));
  }

  // Escribe una fecha en español de Colombia y en la hora de la tienda. Una fecha vacía o rota se muestra como un guion.
  function formatear(valor, opciones, zona = ZONA) {
    if (valor === undefined || valor === null || valor === '') return '—';
    const f = valor instanceof Date ? valor : new Date(valor);
    if (Number.isNaN(f.getTime())) return '—';
    return new Intl.DateTimeFormat('es-CO', { ...opciones, timeZone: zona }).format(f);
  }

  const hoy = (zona = ZONA) => diaLocal(new Date(), zona);

  return { ZONA, diaLocal, diaDe, mesLocal, sumarMeses, mesesEntre, etiquetaMes, inicioDelDia, diaSiguiente, esFechaValida, rangoDeDias, enRango, mesesDelRango, formatear, hoy };
}));
