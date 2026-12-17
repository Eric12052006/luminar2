// Conexión a la base de datos y modelos. La usan el servidor, los scripts y las pruebas, para que todos
// arranquen la base de la misma manera.
const { Sequelize } = require('sequelize');
const config = require('../config');

function crearConexion() {
  const esSqlite = config.DB_DIALECT === 'sqlite';
  const sequelize = new Sequelize(config.DB_NAME, config.DB_USER, config.DB_PASSWORD, {
    host: config.DB_HOST,
    port: config.DB_PORT,
    dialect: config.DB_DIALECT,
    storage: esSqlite ? config.DB_STORAGE : undefined,
    logging: false,
    pool: { max: 5, min: 0, acquire: 30000, idle: 10000 },
  });
  const models = require('../models/init-models')(sequelize);
  models.sequelize = sequelize; // las rutas de órdenes lo usan para abrir transacciones
  return { sequelize, models };
}

module.exports = { crearConexion };
