// Envío de correos. Con CORREO_EN_CONSOLA=si no se manda nada: el correo se escribe en la consola (para pruebas locales).
// Un correo que falla nunca debe tumbar un pedido ni un registro: enviarCorreo no lanza errores, devuelve true o false.
const nodemailer = require('nodemailer');
const config = require('../config');

let transporte = null;
const escapar = (texto) => String(texto == null ? '' : texto)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

async function enviarCorreo({ para, asunto, html, texto }) {
  if (!para) return false;
  if (process.env.CORREO_EN_CONSOLA === 'si') {
    // En una sola línea para poder buscarla en el registro del servidor.
    console.log(`[CORREO] a ${para} | ${asunto} | ${String(texto || '').replace(/\s+/g, ' ')}`);
    return true;
  }
  if (!config.EMAIL_USER) { console.warn(`No se envió "${asunto}" a ${para}: falta EMAIL_USER en el servidor.`); return false; }
  try {
    if (!transporte) transporte = nodemailer.createTransport({ service: 'gmail', auth: { user: config.EMAIL_USER, pass: config.EMAIL_PASS } });
    await transporte.sendMail({ from: config.EMAIL_USER, to: para, subject: asunto, html, text: texto });
    return true;
  } catch (error) {
    console.error(`No se pudo enviar "${asunto}" a ${para}:`, error.message);
    return false;
  }
}

const baseUrl = () => process.env.APP_URL || `http://localhost:${config.PORT}`;

module.exports = { enviarCorreo, escapar, baseUrl };
