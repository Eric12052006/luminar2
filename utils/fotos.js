// Fotos de una prenda: varias, cada una con el color al que corresponde. La primera es la principal (se copia en
// Productos.imagenes para las listas de la tienda). Aquí se revisa todo lo que llega del formulario ANTES de guardar nada
// (planificar) y después se aplica dentro de una transacción (aplicar), para que un error no deje fotos sueltas.
//
// Campos del formulario (además de los archivos "imagenes", la principal, y "fotos", las demás):
//   imagenes_color   color de la foto principal
//   fotos_colores    lista JSON con el color de cada archivo de "fotos", en el mismo orden ("" = para todos los colores)
//   fotos_quitar     lista JSON con los foto_id que se borran
//   fotos_recolorear objeto JSON { foto_id: color } para cambiar el color de fotos ya guardadas
//   foto_principal   foto_id que pasa a ser la principal
const { entero } = require('./valores');
const { tipoDe, guardarImagen, borrarImagen, MENSAJE_FORMATO } = require('./imagenes');

const MAX_FOTOS = 8;
const clave = (color) => String(color || '').trim().toLowerCase();
const listaDeColores = (texto) => String(texto || '').split(',').map((c) => c.trim()).filter(Boolean);

// Un color, una opción: si la lista repite un color (sin distinguir mayúsculas) devuelve el aviso; si no, null.
// Dos tonos del mismo color se distinguen con el nombre ("Rosa" y "Rosa palo").
function errorColorRepetido(lista) {
  const vistos = new Map();
  for (const c of lista) {
    if (vistos.has(clave(c))) {
      const nombre = vistos.get(clave(c));
      return `El color "${nombre}" está repetido. Si son dos tonos, ponles otro nombre, por ejemplo "${nombre} palo".`;
    }
    vistos.set(clave(c), c);
  }
  return null;
}

function leerJson(valor, nombre, forma) {
  if (valor === undefined || valor === null || valor === '') return { valor: undefined };
  let leido = valor;
  if (typeof valor === 'string') {
    try { leido = JSON.parse(valor); } catch (_) { return { error: `El campo ${nombre} no es válido` }; }
  }
  const bien = forma === 'lista' ? Array.isArray(leido) : Boolean(leido) && typeof leido === 'object' && !Array.isArray(leido);
  return bien ? { valor: leido } : { error: `El campo ${nombre} no es válido` };
}

// Revisa los datos y calcula cómo quedará la lista de fotos. Devuelve { plan } o { error } (un mensaje para el personal).
//   cuerpo: lo que llegó en el formulario; archivos: { principal: Buffer|undefined, fotos: Buffer[] };
//   existentes: las fotos guardadas hoy (registros de FotoProducto); colores: la lista de colores con la que quedará la prenda.
function planificar({ cuerpo, archivos, existentes, colores }) {
  const nuevos = [archivos.principal, ...archivos.fotos].filter(Boolean);
  if (nuevos.some((b) => !tipoDe(b))) return { error: MENSAJE_FORMATO };

  const coloresFotos = leerJson(cuerpo.fotos_colores, 'fotos_colores', 'lista');
  const quitarCrudo = leerJson(cuerpo.fotos_quitar, 'fotos_quitar', 'lista');
  const recolorearCrudo = leerJson(cuerpo.fotos_recolorear, 'fotos_recolorear', 'objeto');
  const fallo = [coloresFotos, quitarCrudo, recolorearCrudo].find((r) => r.error);
  if (fallo) return { error: fallo.error };

  const registros = new Map(existentes.map((f) => [f.foto_id, f]));
  const ajena = 'Una de las fotos indicadas no pertenece a esta prenda';
  const quitar = [];
  for (const v of quitarCrudo.valor || []) {
    const id = entero(v);
    if (!registros.has(id)) return { error: ajena };
    if (!quitar.includes(id)) quitar.push(id);
  }
  const recolorear = new Map();
  for (const [k, v] of Object.entries(recolorearCrudo.valor || {})) {
    const id = entero(k);
    if (!registros.has(id)) return { error: ajena };
    recolorear.set(id, v);
  }
  let principal = null;
  if (cuerpo.foto_principal !== undefined && cuerpo.foto_principal !== '') {
    principal = entero(cuerpo.foto_principal);
    if (!registros.has(principal)) return { error: ajena };
    if (quitar.includes(principal)) return { error: 'No puedes quitar la foto que elegiste como principal' };
  }

  // La lista queda así: las fotos que se conservan (en su orden), la principal elegida al frente, y al final las nuevas.
  let filas = existentes
    .filter((f) => !quitar.includes(f.foto_id))
    .map((f) => ({ registro: f, color: f.color, tocada: false }));
  if (principal !== null) {
    const elegida = filas.find((f) => f.registro.foto_id === principal);
    filas = [elegida, ...filas.filter((f) => f !== elegida)];
  }
  const colorPrincipal = typeof cuerpo.imagenes_color === 'string' ? cuerpo.imagenes_color : undefined;
  if (archivos.principal) {
    if (filas.length) filas[0] = { ...filas[0], archivo: archivos.principal, tocada: true, ...(colorPrincipal !== undefined && { color: colorPrincipal }) };
    else filas.unshift({ archivo: archivos.principal, color: colorPrincipal, nueva: true, tocada: true });
  } else if (colorPrincipal !== undefined && filas.length) {
    filas[0] = { ...filas[0], color: colorPrincipal, tocada: true };
  }
  for (const f of filas) {
    if (f.registro && recolorear.has(f.registro.foto_id)) { f.color = recolorear.get(f.registro.foto_id); f.tocada = true; }
  }
  if (coloresFotos.valor !== undefined && coloresFotos.valor.length !== archivos.fotos.length) {
    return { error: 'Indica el color de cada foto (déjalo vacío si es para todos los colores)' };
  }
  archivos.fotos.forEach((archivo, i) => {
    filas.push({ archivo, color: coloresFotos.valor ? coloresFotos.valor[i] : undefined, nueva: true, tocada: true });
  });

  if (filas.length > MAX_FOTOS) return { error: `Una prenda admite hasta ${MAX_FOTOS} fotos` };

  // Cada color debe ser uno de los de la prenda (sin distinguir mayúsculas); se guarda como está escrito en la lista de la prenda.
  const lista = new Map(colores.map((c) => [clave(c), c]));
  // Un color, una foto. Tampoco se guarda una prenda que ya tenía dos del mismo color: hay que quitar una o cambiarle el nombre.
  const usos = new Map();
  for (const f of filas) {
    if (f.color !== undefined && f.color !== null && typeof f.color !== 'string') return { error: 'El color de una foto no es válido' };
    const texto = String(f.color || '').trim();
    if (!texto) { f.color = null; continue; }
    const canonico = lista.get(clave(texto));
    if (!canonico) {
      return { error: f.tocada
        ? `El color "${texto}" no está en la lista de colores de la prenda`
        : `Hay fotos con el color "${texto}": cámbialas o quítalas antes de quitar ese color de la prenda` };
    }
    f.color = canonico;
    const uso = usos.get(clave(canonico));
    if (uso) {
      return { error: f.tocada || uso.tocada
        ? `El color "${canonico}" ya tiene una foto. Si es otro tono, ponle otro nombre en la lista de colores (por ejemplo "${canonico} palo").`
        : `El color "${canonico}" tiene más de una foto. Cada color lleva una sola: quita una o cámbiale el nombre a la otra, por ejemplo "${canonico} palo".` };
    }
    usos.set(clave(canonico), { tocada: f.tocada });
  }

  const igual = filas.length === existentes.length
    && filas.every((f, i) => f.registro && !f.archivo && f.registro.foto_id === existentes[i].foto_id && (f.registro.color || null) === f.color);
  return { plan: { filas, quitar: existentes.filter((f) => quitar.includes(f.foto_id)), cambio: !igual } };
}

// Guarda lo planificado y devuelve la ruta de la foto principal (o null si la prenda se queda sin fotos).
async function aplicar(models, producto, plan, transaction) {
  const { FotoProducto } = models;
  for (const f of plan.quitar) {
    await f.destroy({ transaction });
    await borrarImagen(models, f.ruta, transaction);
  }
  let principal = null;
  for (const [orden, f] of plan.filas.entries()) {
    if (f.nueva) {
      const ruta = await guardarImagen(models, f.archivo, transaction);
      await FotoProducto.create({ producto_id: producto.producto_id, ruta, color: f.color, orden }, { transaction });
      if (orden === 0) principal = ruta;
    } else if (f.archivo) {
      const anterior = f.registro.ruta;
      const ruta = await guardarImagen(models, f.archivo, transaction);
      await f.registro.update({ ruta, color: f.color, orden }, { transaction });
      await borrarImagen(models, anterior, transaction);
      if (orden === 0) principal = ruta;
    } else {
      if (f.registro.orden !== orden || (f.registro.color || null) !== f.color) await f.registro.update({ orden, color: f.color }, { transaction });
      if (orden === 0) principal = f.registro.ruta;
    }
  }
  return principal;
}

// Una prenda con foto principal pero sin filas de fotos (creada por un script, por ejemplo) recibe su fila antes de editarla,
// para que esa foto no se pierda al agregar otras.
async function sincronizarPrincipal(models, producto, transaction) {
  const hay = await models.FotoProducto.count({ where: { producto_id: producto.producto_id }, transaction });
  if (hay || !producto.imagenes) return;
  const colores = listaDeColores(producto.color);
  await models.FotoProducto.create({ producto_id: producto.producto_id, ruta: producto.imagenes, color: colores.length === 1 ? colores[0] : null, orden: 0 }, { transaction });
}

// Borra todas las fotos de una prenda (al eliminarla).
async function borrarFotos(models, producto, transaction) {
  const fotos = await models.FotoProducto.findAll({ where: { producto_id: producto.producto_id }, transaction });
  await models.FotoProducto.destroy({ where: { producto_id: producto.producto_id }, transaction });
  for (const f of fotos) await borrarImagen(models, f.ruta, transaction);
  await borrarImagen(models, producto.imagenes, transaction);
}

module.exports = { MAX_FOTOS, listaDeColores, errorColorRepetido, planificar, aplicar, sincronizarPrincipal, borrarFotos };
