// Migraciones versionadas: cada cambio de estructura de la base es un archivo numerado en /migrations que se aplica
// una sola vez y queda anotado en la tabla "Migraciones". Al arrancar el servidor:
//   - base nueva (sin la tabla Usuarios): se crea el esquema completo y todas las migraciones se marcan como aplicadas;
//   - base existente: se aplican, en orden, las migraciones que falten y después se crean las tablas nuevas que falten.
// Solo se avanza: no hay "deshacer". Cada migración debe poder repetirse sin romper nada (por si otra copia del
// servidor arranca a la vez o la base ya tenía el cambio), y no debe leer modelos completos: los modelos describen el
// esquema final y una base vieja todavía no tiene todas sus columnas (usa `attributes` o consultas directas).
const fs = require('fs');
const path = require('path');
const { DataTypes } = require('sequelize');

const DIRECTORIO = path.join(__dirname, '..', 'migrations');
const PATRON = /^\d{3,}-[a-z0-9-]+\.js$/;

function definirModelo(sequelize) {
  return sequelize.models.Migracion || sequelize.define('Migracion', {
    nombre: { type: DataTypes.STRING(120), primaryKey: true },
    aplicada_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  }, { tableName: 'Migraciones', timestamps: false });
}

function listar(dir) {
  return fs.readdirSync(dir)
    .filter((archivo) => PATRON.test(archivo))
    .sort()
    .map((archivo) => ({ nombre: archivo.replace(/\.js$/, ''), ruta: path.join(dir, archivo) }));
}

async function tablaExiste(sequelize, nombre) {
  const tablas = await sequelize.getQueryInterface().showAllTables();
  return tablas
    .map((t) => (typeof t === 'string' ? t : t.tableName || t.name))
    .some((t) => String(t).toLowerCase() === nombre.toLowerCase());
}

// Lo que reciben las migraciones: la conexión, los modelos y ayudantes que no fallan si el cambio ya estaba hecho.
function crearContexto(sequelize, models) {
  const consultas = sequelize.getQueryInterface();
  return {
    sequelize,
    models,
    consultas,
    dialecto: sequelize.getDialect(),
    tablaExiste: (tabla) => tablaExiste(sequelize, tabla),
    columnas: (tabla) => consultas.describeTable(tabla),
    // Agrega la columna si no existe. Devuelve true si la agregó.
    async agregarColumna(tabla, columna, definicion) {
      const columnas = await consultas.describeTable(tabla);
      if (columnas[columna]) return false;
      await consultas.addColumn(tabla, columna, definicion);
      return true;
    },
    // Crea el índice si no existe (se identifica por su nombre). Devuelve true si lo creó.
    async agregarIndice(tabla, campos, opciones) {
      const indices = await consultas.showIndex(tabla);
      if (indices.some((i) => i.name === opciones.name)) return false;
      await consultas.addIndex(tabla, campos, opciones);
      return true;
    },
    // Crea la tabla de un modelo si todavía no existe (con los índices que el modelo declare).
    crearTabla: (modelo) => modelo.sync(),
  };
}

// Aplica las migraciones pendientes. Devuelve los nombres de las que aplicó esta copia del servidor.
async function ejecutar({ sequelize, models = {}, dir = DIRECTORIO, log = console.log }) {
  const Migracion = definirModelo(sequelize);
  await Migracion.sync();
  const hechas = new Set((await Migracion.findAll({ attributes: ['nombre'] })).map((m) => m.nombre));
  const contexto = crearContexto(sequelize, models);
  const aplicadas = [];
  for (const migracion of listar(dir).filter((m) => !hechas.has(m.nombre))) {
    try {
      await require(migracion.ruta).up(contexto);
    } catch (error) {
      // Otra copia del servidor pudo aplicarla justo antes: entonces no hay nada que hacer.
      if (await Migracion.findByPk(migracion.nombre)) continue;
      error.message = `La migración ${migracion.nombre} falló: ${error.message}`;
      throw error;
    }
    await Migracion.findOrCreate({ where: { nombre: migracion.nombre }, defaults: { nombre: migracion.nombre, aplicada_en: new Date() } });
    aplicadas.push(migracion.nombre);
    log(`Migración aplicada: ${migracion.nombre}`);
  }
  return aplicadas;
}

// Deja la base lista para usar: la crea si es nueva, o la actualiza si es de una versión anterior.
async function prepararBase({ sequelize, models, dir = DIRECTORIO, log = console.log, alter = false }) {
  await sequelize.authenticate();
  const baseNueva = !(await tablaExiste(sequelize, 'Usuarios'));
  if (baseNueva) {
    await sequelize.sync();
    const Migracion = definirModelo(sequelize);
    await Migracion.sync();
    const nombres = listar(dir).map((m) => m.nombre);
    await Migracion.bulkCreate(nombres.map((nombre) => ({ nombre, aplicada_en: new Date() })), { ignoreDuplicates: true });
    log(`Base nueva: se creó el esquema completo (${nombres.length} migraciones marcadas como aplicadas).`);
    return { nueva: true, aplicadas: [] };
  }
  const aplicadas = await ejecutar({ sequelize, models, dir, log });
  // Crea las tablas que falten. Modificar tablas existentes con alter solo se hace si se pide (DB_SYNC_ALTER=si),
  // porque puede borrar datos: para cambios de estructura se usan migraciones.
  await sequelize.sync(alter ? { alter: true } : {});
  return { nueva: false, aplicadas };
}

module.exports = { ejecutar, prepararBase, tablaExiste, DIRECTORIO };
