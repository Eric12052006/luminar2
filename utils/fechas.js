// Fechas en la hora de la tienda (Colombia por defecto). El servidor puede estar en cualquier zona (Railway usa UTC),
// pero un "día" de la tienda empieza a medianoche en Bogotá. Nada de esto depende de la zona del servidor ni cambia
// process.env.TZ. La zona se puede cambiar con ZONA_HORARIA en el .env.

const ZONA_POR_DEFECTO = 'America/Bogota';

function zonaValida(zona) {
  if (typeof zona !== 'string' || !zona) return false;
  try { new Intl.DateTimeFormat('es-CO', { timeZone: zona }); return true; } catch (_) { return false; }
}

// La zona configurada; si no es válida, la de Colombia.
function zonaActual() {
  return zonaValida(process.env.ZONA_HORARIA) ? process.env.ZONA_HORARIA : ZONA_POR_DEFECTO;
}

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
function diaLocal(fecha, zona = zonaActual()) {
  const p = partes(fecha, zona);
  return `${String(p.year).padStart(4, '0')}-${dos(p.month)}-${dos(p.day)}`;
}

// Milisegundos de diferencia entre la hora de la pared en la zona y UTC, en ese instante.
function desfase(fecha, zona) {
  const p = partes(fecha, zona);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(fecha.getTime() / 1000) * 1000;
}

// El instante en que empieza ese día (AAAA-MM-DD) en la zona. Se calcula dos veces por si el cambio de hora cae en medio.
function inicioDelDia(texto, zona = zonaActual()) {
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

// Para filtrar por días completos: "desde" se incluye y "hasta" se deja fuera (es el inicio del día siguiente al indicado).
function rangoDeDias(desde, hasta, zona = zonaActual()) {
  return {
    desde: desde ? inicioDelDia(desde, zona) : null,
    hasta: hasta ? inicioDelDia(diaSiguiente(hasta), zona) : null,
  };
}

const hoy = (zona = zonaActual()) => diaLocal(new Date(), zona);

module.exports = { ZONA_POR_DEFECTO, zonaValida, zonaActual, diaLocal, inicioDelDia, diaSiguiente, esFechaValida, rangoDeDias, hoy };
