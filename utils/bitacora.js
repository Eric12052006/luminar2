// Bitácora de cambios: quién cambió qué y cuándo. La lee solo el administrador (GET /api/bitacora) y ninguna ruta la
// modifica ni la borra.
//
// Qué guarda: el nombre de quien actuó, la acción y lo que cambió en una lista cerrada de campos (antes y después).
// Qué nunca guarda: contraseñas ni claves cifradas, el texto de notas, descripciones o reseñas, ni datos de contacto de
// clientes y cuentas (teléfono, dirección, correo). De esos campos "privados" solo anota que cambiaron.
//
// Si anotar falla, la operación sigue adelante y el error queda en el registro del servidor: una bitácora caída no
// debe impedir que la tienda venda.

const { leerGuardado } = require('./permisos');

const ACCIONES = {
  'producto.crear': 'Creó una prenda',
  'producto.editar': 'Editó una prenda',
  'producto.eliminar': 'Eliminó una prenda',
  'categoria.crear': 'Creó una categoría',
  'categoria.editar': 'Editó una categoría',
  'categoria.eliminar': 'Eliminó una categoría',
  'pedido.crear': 'Registró una venta',
  'pedido.editar': 'Editó un pedido',
  'pedido.eliminar': 'Eliminó un pedido',
  'pago.crear': 'Registró un pago',
  'pago.editar': 'Editó un pago',
  'usuario.crear': 'Creó una cuenta',
  'usuario.editar': 'Editó una cuenta',
  'usuario.eliminar': 'Eliminó una cuenta',
  'usuario.2fa_activar': 'Activó la verificación en dos pasos',
  'usuario.2fa_desactivar': 'Desactivó la verificación en dos pasos',
  'usuario.2fa_codigos': 'Generó códigos de respaldo nuevos',
  'usuario.2fa_reiniciar': 'Quitó la verificación en dos pasos de una cuenta',
  'cliente.crear': 'Creó un cliente',
  'cliente.editar': 'Editó un cliente',
  'cliente.eliminar': 'Eliminó un cliente',
  'resena.eliminar': 'Eliminó una reseña',
};
const ENTIDADES = [...new Set(Object.keys(ACCIONES).map((accion) => accion.split('.')[0]))];

// Los únicos campos que se comparan, y cómo: texto y número se muestran con su antes y después; lista es un arreglo
// (los permisos); privado solo avisa que cambió, sin mostrar el valor.
const CAMPOS = {
  producto: { nombre_producto: 'texto', precio: 'numero', cantidad_stock: 'numero', categoria_id: 'numero', estado: 'texto', color: 'texto', talla: 'texto', especificaciones: 'texto', descripcion: 'privado', imagenes: 'privado' },
  categoria: { nombre_categoria: 'texto', categoria_padre_id: 'numero', estado: 'texto', descripcion: 'privado' },
  pedido: { codigo_orden: 'texto', cliente_id: 'numero', estado: 'texto', canal: 'texto', total: 'numero', notas: 'privado', direccion_envio: 'privado', fecha_entrega_estimada: 'privado' },
  pago: { codigo_pago: 'texto', orden_id: 'numero', monto: 'numero', metodo_pago: 'texto', estado_pago: 'texto', referencia_transaccion: 'privado' },
  usuario: { nombre: 'texto', apellido: 'texto', rol_id: 'numero', permisos: 'lista', estado: 'texto', correo_electronico: 'privado', contrasena: 'privado' },
  cliente: { nombre: 'texto', apellido: 'texto', correo_electronico: 'privado', telefono: 'privado', direccion: 'privado', ciudad: 'privado', codigo_postal: 'privado', genero: 'privado' },
  resena: { producto_id: 'numero', cliente_id: 'numero', calificacion: 'numero', comentario: 'privado' },
};

const sinValor = (v) => v === null || v === undefined || v === '';

function normalizar(tipo, valor) {
  if (sinValor(valor)) return null;
  if (tipo === 'numero') { const n = Number(valor); return Number.isFinite(n) ? n : null; }
  if (tipo === 'lista') {
    // Los permisos de una cuenta se guardan como texto JSON.
    const lista = typeof valor === 'string' ? leerGuardado(valor) : valor;
    return Array.isArray(lista) ? lista.map(String) : null;
  }
  return String(valor).slice(0, 200);
}
const mismo = (tipo, a, b) => (tipo === 'privado'
  ? JSON.stringify(sinValor(a) ? null : a) === JSON.stringify(sinValor(b) ? null : b)
  : JSON.stringify(normalizar(tipo, a)) === JSON.stringify(normalizar(tipo, b)));

// Qué cambió entre dos fotos de la misma cosa. Sin "antes" es una creación; sin "después", una eliminación; sin
// diferencias devuelve null (guardar sin cambiar nada no deja huella).
function diferencias(entidad, antes, despues) {
  const salida = {};
  for (const [campo, tipo] of Object.entries(CAMPOS[entidad])) {
    if (antes && despues) {
      if (mismo(tipo, antes[campo], despues[campo])) continue;
      salida[campo] = tipo === 'privado' ? { modificado: true } : { antes: normalizar(tipo, antes[campo]), despues: normalizar(tipo, despues[campo]) };
    } else if (despues) {
      if (tipo === 'privado' || sinValor(despues[campo])) continue;
      salida[campo] = { despues: normalizar(tipo, despues[campo]) };
    } else if (antes) {
      if (tipo === 'privado' || sinValor(antes[campo])) continue;
      salida[campo] = { antes: normalizar(tipo, antes[campo]) };
    }
  }
  return Object.keys(salida).length ? salida : null;
}

const esPersonal = (req) => !!(req && req.usuario) && [2, 3].includes(req.usuario.rol_id);
const nombreDe = (persona) => [persona && persona.nombre, persona && persona.apellido].filter(Boolean).join(' ').trim();

// Anota una acción de quien tiene la sesión abierta. Se llama dentro de la transacción del cambio cuando la hay: si
// el cambio se deshace, la anotación también.
async function anotar(models, req, { accion, entidad_id = null, resumen, detalle = null }, transaction) {
  try {
    if (!ACCIONES[accion]) throw new Error(`Acción desconocida: ${accion}`);
    const u = req && req.usuario;
    await models.Bitacora.create({
      usuario_id: u ? u.usuario_id : null,
      usuario_nombre: u && u.nombre ? String(u.nombre).slice(0, 120) : null,
      accion,
      entidad: accion.split('.')[0],
      entidad_id,
      resumen: String(resumen).slice(0, 200),
      detalle: detalle && Object.keys(detalle).length ? JSON.stringify(detalle) : null,
      fecha: new Date(),
    }, { transaction });
  } catch (error) {
    console.error('No se pudo anotar en la bitácora:', error.message);
  }
}

module.exports = { ACCIONES, ENTIDADES, CAMPOS, diferencias, anotar, esPersonal, nombreDe };
