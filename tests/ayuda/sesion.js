'use strict';
// Una "persona" que usa la tienda: guarda su cookie de sesión entre peticiones.

class Sesion {
  constructor(base) {
    this.base = base;
    this.cookie = '';
  }

  // Hace una petición a la API. Devuelve { s: estado, j: JSON (o null), texto, cab: cabeceras }.
  // Si el cuerpo es un FormData se envía como formulario con archivos; si no, como JSON.
  async f(metodo, ruta, cuerpo, cabeceras = {}) {
    const h = { ...cabeceras };
    let body;
    if (typeof FormData !== 'undefined' && cuerpo instanceof FormData) body = cuerpo;
    else if (cuerpo !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(cuerpo);
    }
    if (this.cookie) h.Cookie = this.cookie;
    const r = await fetch(this.base + ruta, { method: metodo, headers: h, body, redirect: 'manual' });
    for (const c of r.headers.getSetCookie()) {
      const m = /^luminar_sesion=([^;]*)/.exec(c);
      if (m) this.cookie = m[1] ? `luminar_sesion=${m[1]}` : '';
    }
    const texto = await r.text();
    let j = null;
    try { j = JSON.parse(texto); } catch (_) { /* la respuesta no era JSON */ }
    return { s: r.status, j, texto, cab: r.headers };
  }

  get(ruta) { return this.f('GET', ruta); }

  post(ruta, cuerpo) { return this.f('POST', ruta, cuerpo === undefined ? {} : cuerpo); }

  put(ruta, cuerpo) { return this.f('PUT', ruta, cuerpo === undefined ? {} : cuerpo); }

  delete(ruta) { return this.f('DELETE', ruta); }

  // Inicia sesión. Si sale bien, guarda en this.perfil lo que devolvió el servidor (usuario_id, rol_id, permisos…).
  async entrar(cuenta) {
    const r = await this.f('POST', '/api/user/login', { correo_electronico: cuenta.correo, contrasena: cuenta.clave });
    if (r.s === 200) this.perfil = r.j;
    return r;
  }

  // Descarga un archivo (una imagen, por ejemplo) con la sesión actual.
  async bytes(ruta, cabeceras = {}) {
    const h = { ...cabeceras };
    if (this.cookie) h.Cookie = this.cookie;
    const r = await fetch(this.base + ruta, { headers: h, redirect: 'manual' });
    return { s: r.status, cab: r.headers, datos: Buffer.from(await r.arrayBuffer()) };
  }
}

module.exports = { Sesion };
