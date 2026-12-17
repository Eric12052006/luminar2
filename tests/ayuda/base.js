'use strict';
// Mirar una base SQLite desde las pruebas, sin pasar por la aplicación.

const sqlite3 = require('sqlite3');
const { Sequelize } = require('sequelize');

function abrir(archivo) {
  const db = new sqlite3.Database(archivo);
  return {
    todas: (sql, parametros = []) => new Promise((resolver, rechazar) => db.all(sql, parametros, (e, filas) => (e ? rechazar(e) : resolver(filas)))),
    correr: (sql, parametros = []) => new Promise((resolver, rechazar) => db.run(sql, parametros, function fin(e) { return e ? rechazar(e) : resolver(this); })),
    ejecutar: (sql) => new Promise((resolver, rechazar) => db.exec(sql, (e) => (e ? rechazar(e) : resolver()))),
    cerrar: () => new Promise((resolver) => db.close(() => resolver())),
  };
}

// Los modelos de la aplicación sobre una base en memoria, solo para saber qué tablas y columnas deberían existir.
function modelosEsperados() {
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const models = require('../../models/init-models')(sequelize);
  return { sequelize, models };
}

// Compara la base real con los modelos: devuelve la lista de tablas y columnas que faltan.
async function faltantes(archivo) {
  const { models } = modelosEsperados();
  const db = abrir(archivo);
  const problemas = [];
  try {
    const tablas = new Set((await db.todas("SELECT name FROM sqlite_master WHERE type = 'table'")).map((t) => t.name));
    for (const modelo of Object.values(models)) {
      const tabla = modelo.getTableName();
      const nombre = typeof tabla === 'string' ? tabla : tabla.tableName;
      if (!tablas.has(nombre)) { problemas.push(`falta la tabla ${nombre}`); continue; }
      const columnas = new Set((await db.todas(`PRAGMA table_info(\`${nombre}\`)`)).map((c) => c.name));
      for (const atributo of Object.values(modelo.rawAttributes)) {
        if (!columnas.has(atributo.field)) problemas.push(`falta la columna ${nombre}.${atributo.field}`);
      }
    }
  } finally {
    await db.cerrar();
  }
  return problemas;
}

module.exports = { abrir, faltantes, modelosEsperados };
