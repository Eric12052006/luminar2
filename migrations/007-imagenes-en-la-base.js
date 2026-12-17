// Fotos en la base de datos. Las fotos que antes se guardaron como archivos en public/images (con nombre de 24 letras y
// números) se copian a la tabla Imagenes y las prendas y perfiles pasan a apuntar a /imagenes/<número>. Los archivos se
// dejan donde están. Si un archivo ya no existe (por ejemplo, el alojamiento lo borró al reiniciar), el dato no se toca:
// solo se avisa, para que se suba la foto de nuevo.
const fs = require('fs');
const path = require('path');
const { tipoDe } = require('../utils/imagenes');

const CARPETA = path.join(__dirname, '..', 'public', 'images');
const SUBIDA = /^\/images\/([0-9a-f]{24}\.(?:jpe?g|png|webp|gif))$/;
const DONDE = [['Productos', 'imagenes', 'producto_id'], ['Usuarios', 'imagen_perfil', 'usuario_id']];

exports.up = async (ctx) => {
  const { Imagen } = ctx.models;
  await ctx.crearTabla(Imagen);
  let importadas = 0;
  let perdidas = 0;
  for (const [tabla, columna, clave] of DONDE) {
    const [filas] = await ctx.sequelize.query(`SELECT ${clave} AS id, ${columna} AS ruta FROM ${tabla} WHERE ${columna} LIKE '/images/%'`);
    for (const fila of filas) {
      const m = SUBIDA.exec(fila.ruta);
      if (!m) continue; // una imagen fija de la tienda (por ejemplo las de demostración): se queda como está
      const archivo = path.join(CARPETA, m[1]);
      const datos = fs.existsSync(archivo) ? fs.readFileSync(archivo) : null;
      const mime = datos && tipoDe(datos);
      if (!mime) { perdidas++; continue; }
      const imagen = await Imagen.create({ mime, hash: require('crypto').createHash('sha256').update(datos).digest('hex'), bytes: datos.length, datos });
      await ctx.sequelize.query(`UPDATE ${tabla} SET ${columna} = :ruta WHERE ${clave} = :id`, { replacements: { ruta: `/imagenes/${imagen.imagen_id}`, id: fila.id } });
      importadas++;
    }
  }
  if (importadas) console.log(`Fotos: ${importadas} pasaron de archivos a la base de datos.`);
  if (perdidas) console.log(`Fotos: ${perdidas} ${perdidas === 1 ? 'foto ya no está' : 'fotos ya no están'} en el servidor; sube ${perdidas === 1 ? 'esa foto' : 'esas fotos'} de nuevo.`);
};
