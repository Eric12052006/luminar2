'use strict';
// Apagado ordenado. Cuando la plataforma (Docker, Railway, Render, un despliegue nuevo) o quien corre el servidor pide que
// termine (SIGTERM, o Ctrl+C = SIGINT), primero se deja de aceptar conexiones nuevas y se esperan las peticiones en curso;
// después se cierra la base de datos y se sale. Si algo se cuelga, se sale igual pasado un tiempo, para no quedar zombi.

function crearApagado({ servidor, cerrarBase, proceso = process, log = console, limiteMs = 10000 }) {
  let apagando = false;

  const terminar = (codigo) => proceso.exit(codigo);

  const apagar = (senal) => {
    if (apagando) return; // una segunda señal mientras se apaga no repite nada
    apagando = true;
    log.log(`Recibido ${senal}: cerrando el servidor...`);

    const plazo = setTimeout(() => {
      log.error(`Las peticiones en curso no terminaron a tiempo (${limiteMs} ms); se sale de todos modos.`);
      terminar(1);
    }, limiteMs);
    if (plazo.unref) plazo.unref();

    servidor.close(async () => {
      clearTimeout(plazo);
      try {
        await cerrarBase();
        log.log('Servidor y base de datos cerrados.');
        terminar(0);
      } catch (error) {
        log.error(`No se pudo cerrar la base de datos: ${error.message}`);
        terminar(1);
      }
    });
    // Las conexiones abiertas sin ninguna petición en curso no deben retrasar el cierre.
    if (typeof servidor.closeIdleConnections === 'function') servidor.closeIdleConnections();
  };

  proceso.on('SIGTERM', () => apagar('SIGTERM'));
  proceso.on('SIGINT', () => apagar('SIGINT'));
  return { apagar };
}

module.exports = { crearApagado };
