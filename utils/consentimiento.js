// Consentimiento de datos: anotar que alguien aceptó las políticas y leer la aceptación vigente de cada persona.
// La aceptación vigente es la fila más reciente; una anterior a la versión actual de las políticas se marca como
// "no vigente". A quien ya existía antes de esta función no se le inventa una aceptación: queda "sin registro".

const config = require('../config');
const { normalizarCorreo } = require('./correo');

const DOCUMENTO = 'politicas';
const ORIGENES = ['registro', 'mostrador', 'google'];

// Anota la aceptación. Se llama dentro de la transacción que crea la cuenta o la ficha, para que no quede una sin la otra.
async function registrar(models, { usuario_id = null, cliente_id = null, correo, origen, responsable = null }, transaction) {
  if (!ORIGENES.includes(origen)) throw new Error(`Origen de consentimiento desconocido: ${origen}`);
  return models.Consentimiento.create({
    usuario_id,
    cliente_id,
    correo: normalizarCorreo(correo).slice(0, 100),
    documento: DOCUMENTO,
    version: config.VERSION_POLITICAS,
    origen,
    responsable: responsable ? String(responsable).slice(0, 120) : null,
    aceptado_en: new Date(),
  }, { transaction });
}

const resumen = (fila) => ({
  version: fila.version,
  origen: fila.origen,
  aceptado_en: fila.aceptado_en,
  registrado_por: fila.responsable || null,
  vigente: fila.version === config.VERSION_POLITICAS,
});

// La aceptación vigente de cada persona (o null si no hay). `personas` es una lista de { clave, usuario_id, cliente_id };
// una persona puede tener cuenta, ficha de cliente o ambas, y vale la más reciente de las dos.
async function vigentesDe(models, personas) {
  const filas = await models.Consentimiento.findAll({
    where: { documento: DOCUMENTO },
    attributes: ['consentimiento_id', 'usuario_id', 'cliente_id', 'version', 'origen', 'responsable', 'aceptado_en'],
    order: [['consentimiento_id', 'DESC']],
    raw: true,
  });
  const porUsuario = new Map();
  const porCliente = new Map();
  for (const fila of filas) { // de la más reciente a la más antigua: la primera de cada persona es la vigente
    if (fila.usuario_id && !porUsuario.has(fila.usuario_id)) porUsuario.set(fila.usuario_id, fila);
    if (fila.cliente_id && !porCliente.has(fila.cliente_id)) porCliente.set(fila.cliente_id, fila);
  }
  return new Map(personas.map((p) => {
    const candidatas = [p.usuario_id && porUsuario.get(p.usuario_id), p.cliente_id && porCliente.get(p.cliente_id)].filter(Boolean);
    const ultima = candidatas.sort((a, b) => b.consentimiento_id - a.consentimiento_id)[0];
    return [p.clave, ultima ? resumen(ultima) : null];
  }));
}

module.exports = { DOCUMENTO, ORIGENES, registrar, vigentesDe, resumen };
