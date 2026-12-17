'use strict';
// Direcciones de envío guardadas por un cliente: qué lleva cada una, cómo se revisa lo que llega y cómo se copia al pedido.

// Cuántas direcciones puede guardar cada cliente.
const MAXIMO = 10;

// Cuántos caracteres admite cada dato (los usa también el modelo, para que la base y la revisión digan lo mismo).
const LIMITES = {
  etiqueta: 40, destinatario: 120, telefono: 20, direccion: 200, complemento: 100,
  ciudad: 100, departamento: 100, codigo_postal: 10, indicaciones: 250,
};
const CAMPOS = Object.keys(LIMITES);

const OBLIGATORIOS = {
  etiqueta: 'Ponle un nombre a la dirección (por ejemplo, Casa o Trabajo)',
  destinatario: 'Escribe el nombre de quien recibe el pedido',
  telefono: 'Escribe un teléfono de contacto',
  direccion: 'Escribe la dirección: calle, número y barrio',
  ciudad: 'Escribe la ciudad',
};

const DEMASIADO_LARGO = {
  etiqueta: 'El nombre de la dirección es demasiado largo',
  destinatario: 'El nombre de quien recibe es demasiado largo',
  telefono: 'El teléfono es demasiado largo',
  direccion: 'La dirección es demasiado larga',
  complemento: 'El complemento es demasiado largo',
  ciudad: 'La ciudad es demasiado larga',
  departamento: 'El departamento es demasiado largo',
  codigo_postal: 'El código postal es demasiado largo',
  indicaciones: 'Las indicaciones son demasiado largas',
};

// Lo que además de la longitud debe cumplir un dato (el teléfono sigue la misma regla que el registro).
const FORMATOS = {
  telefono: {
    error: 'El teléfono no es válido. Usa entre 7 y 15 números.',
    cumple: (t) => {
      const digitos = t.replace(/\D/g, '').length;
      return /^\+?[\d\s()-]+$/.test(t) && digitos >= 7 && digitos <= 15;
    },
  },
  direccion: { error: 'La dirección es muy corta: escribe calle, número y barrio.', cumple: (t) => t.length >= 5 },
  ciudad: { error: 'La ciudad no es válida.', cumple: (t) => t.length >= 2 },
  codigo_postal: { error: 'El código postal no es válido.', cumple: (t) => /^[A-Za-z0-9 -]{3,10}$/.test(t) },
};

// Un dato suelto: devuelve { valor } (texto sin espacios sobrantes, o null si era opcional y vino vacío) o { error }.
function revisarCampo(campo, crudo) {
  if (crudo !== undefined && crudo !== null && typeof crudo !== 'string') return { error: 'Este dato no es válido.' };
  const texto = typeof crudo === 'string' ? crudo.trim() : '';
  if (!texto) return campo in OBLIGATORIOS ? { error: OBLIGATORIOS[campo] } : { valor: null };
  if (texto.length > LIMITES[campo]) return { error: `${DEMASIADO_LARGO[campo]} (máximo ${LIMITES[campo]} caracteres).` };
  const formato = FORMATOS[campo];
  if (formato && !formato.cumple(texto)) return { error: formato.error };
  return { valor: texto };
}

// Revisa lo que manda el formulario. Devuelve { datos } con solo los campos conocidos, o { error, campo }.
// Con { parcial: true } (una edición) solo se revisan los datos que llegan; un dato obligatorio no puede quedar vacío.
// El dueño (cliente_id), el identificador y la fecha nunca se toman del formulario.
function validar(cuerpo, { parcial = false } = {}) {
  const entrada = cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo) ? cuerpo : {};
  const datos = {};
  for (const campo of CAMPOS) {
    if (parcial && entrada[campo] === undefined) continue;
    const r = revisarCampo(campo, entrada[campo]);
    if (r.error) return { error: r.error, campo };
    datos[campo] = r.valor;
  }
  const principal = entrada.es_principal;
  if (principal !== undefined && principal !== null) {
    if (typeof principal !== 'boolean') return { error: 'es_principal solo puede ser verdadero o falso.', campo: 'es_principal' };
    datos.es_principal = principal;
  }
  return { datos };
}

// El texto que se copia al pedido (en una línea, para que se lea igual en la lista, en el correo y en el despacho).
function textoDeEnvio(d) {
  const calle = [d.direccion, d.complemento].filter(Boolean).join(', ');
  const lugar = [d.ciudad, d.departamento].filter(Boolean).join(', ') + (d.codigo_postal ? ` ${d.codigo_postal}` : '');
  return [d.destinatario, `Tel. ${d.telefono}`, calle, lugar, d.indicaciones ? `Indicaciones: ${d.indicaciones}` : '']
    .filter(Boolean).join(' · ');
}

module.exports = { MAXIMO, LIMITES, validar, textoDeEnvio };
