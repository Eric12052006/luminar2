// Fotos guardadas en la base: GET /imagenes/:id. Son públicas (las ven los visitantes de la tienda) y no cambian nunca,
// así que el navegador las guarda un año.
const express = require('express');
const { leerImagen } = require('../utils/imagenes');

module.exports = (models) => {
  const router = express.Router();

  router.get('/:id', async (req, res) => {
    try {
      if (!/^\d{1,10}$/.test(req.params.id)) return res.status(404).end();
      const foto = await leerImagen(models, Number(req.params.id));
      if (!foto) return res.status(404).end();
      const etag = `"${foto.hash}"`;
      res.set({
        'Content-Type': foto.mime,
        'Cache-Control': 'public, max-age=31536000, immutable',
        ETag: etag,
        // Aunque algún día entrara algo raro, el navegador no puede tratarlo como una página.
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      if (req.headers['if-none-match'] === etag) return res.status(304).end();
      return res.send(foto.datos);
    } catch (error) {
      console.error('Error al leer una foto:', error);
      return res.status(500).end();
    }
  });

  return router;
};
