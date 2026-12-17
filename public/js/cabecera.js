// Cabecera compartida de la tienda: logo, menú para pantallas pequeñas y buscador.
(function () {
  'use strict';

  function crearLogo(opciones) {
    const o = opciones || {};
    const raiz = document.createElement('span');
    raiz.className = 'logo-luminar' + (o.grande ? ' logo-luminar--grande' : '') + (o.claro ? ' logo-luminar--claro' : '');
    const firma = document.createElement('span');
    firma.className = 'logo-luminar__firma';
    firma.textContent = 'Calidad 100%';
    const nombre = document.createElement('span');
    nombre.className = 'logo-luminar__nombre';
    nombre.textContent = 'LUMINAR';
    raiz.append(firma, nombre);
    return raiz;
  }
  window.LogoLuminar = crearLogo;

  // Las fuentes del logo se piden una sola vez.
  if (!document.querySelector('link[data-fuentes-logo]')) {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600&family=Parisienne&display=swap';
    l.dataset.fuentesLogo = '1';
    document.head.append(l);
  }

  function iniciar() {
    // Logo
    document.querySelectorAll('.nav__logo').forEach((a) => {
      a.setAttribute('aria-label', 'Luminar, ir al inicio');
      a.replaceChildren(crearLogo());
    });

    // Menú de pantallas pequeñas
    const nav = document.querySelector('nav.nav');
    const menu = document.getElementById('nav__menu');
    if (nav && menu && !nav.querySelector('.nav__toggle')) {
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.className = 'nav__toggle';
      boton.setAttribute('aria-label', 'Abrir el menú');
      boton.setAttribute('aria-expanded', 'false');
      boton.setAttribute('aria-controls', 'nav__menu');
      boton.append(document.createElement('span'), document.createElement('span'), document.createElement('span'));
      nav.append(boton);
      const alternar = (abrir) => {
        const ver = typeof abrir === 'boolean' ? abrir : !menu.classList.contains('abierto');
        menu.classList.toggle('abierto', ver);
        boton.setAttribute('aria-expanded', String(ver));
        boton.setAttribute('aria-label', ver ? 'Cerrar el menú' : 'Abrir el menú');
      };
      boton.addEventListener('click', () => alternar());
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') alternar(false); });
      window.addEventListener('resize', () => { if (window.innerWidth > 991) alternar(false); });
    }

    // Buscador: en la tienda filtra en la misma página; en las demás lleva a la tienda con la búsqueda.
    const caja = document.querySelector('.header_search');
    const campo = caja && caja.querySelector('input');
    if (campo) {
      campo.setAttribute('aria-label', 'Buscar productos');
      campo.setAttribute('type', 'search');
      campo.setAttribute('enterkeyhint', 'search');
      const aqui = document.body.dataset.buscador === 'local';
      const ruta = location.pathname;
      const esCliente = /Cliente(\/|$)/.test(ruta);
      const tienda = esCliente ? '/shopCliente' : '/shopPortal';
      const boton = caja.querySelector('button');
      if (boton) { boton.type = 'button'; boton.setAttribute('aria-label', 'Buscar'); }
      const buscar = () => {
        if (aqui) { campo.dispatchEvent(new Event('input', { bubbles: true })); return; }
        const q = campo.value.trim();
        location.href = q ? `${tienda}?q=${encodeURIComponent(q)}` : tienda;
      };
      campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); buscar(); } });
      if (boton) boton.addEventListener('click', buscar);
    }
  }

  // Pie de página único para todas las vistas del cliente. Cada página solo trae <footer class="footer"></footer>
  // (o ninguno: entonces se agrega al final de la página) y este código lo llena.
  function pintarPie() {
    const rol = Number(localStorage.getItem('rol_id'));
    const personal = rol === 2 || rol === 3; // el personal recorre la tienda como vista de cliente y no tiene cuenta de cliente
    const enlace = (href, texto, nueva) => `<li><a href="${href}"${nueva ? ' target="_blank" rel="noopener"' : ''}>${texto}</a></li>`;
    const enlaces = [
      enlace('/shopCliente', 'Tienda'),
      personal ? '' : enlace('/editarperfilCliente', 'Mi cuenta'),
      personal ? '' : enlace('/whishlistCliente', 'Lista de deseos'),
      personal ? '' : enlace('/ordersCliente', 'Pedidos'),
      personal ? '' : enlace('/cartCliente', 'Carrito'),
      enlace('/privacy-policy', 'Políticas de privacidad', true),
      enlace('/politicas-de-uso', 'Políticas de uso', true),
    ].join('');
    let pie = document.querySelector('footer.footer');
    if (!pie) {
      pie = document.createElement('footer');
      pie.className = 'footer';
      const primerScript = [...document.body.children].find((n) => n.tagName === 'SCRIPT');
      document.body.insertBefore(pie, primerScript || null);
    }
    pie.innerHTML = `
      <div class="container">
        <div class="footer__content">
          <div class="footer__links">
            <h4 class="footer__title">Enlaces útiles</h4>
            <ul class="footer__list">${enlaces}</ul>
          </div>
          <div class="footer__contact">
            <h4 class="footer__title">Contáctanos</h4>
            <p>Teléfono: +57 3134717406</p>
            <p>Email: luminaropa@gmail.com</p>
            <p>Dirección: Neos Centro, Calle 12 B, 9-40</p>
          </div>
          <div class="footer__social">
            <h4 class="footer__title">Síguenos</h4>
            <ul class="footer__social-list">
              <li><a href="https://www.facebook.com/profile.php?id=61550964364030" target="_blank" rel="noopener"><i class="fi fi-rr-facebook" aria-hidden="true"></i> Facebook</a></li>
              <li><a href="https://www.tiktok.com/@luminar.2023" target="_blank" rel="noopener"><i class="fi fi-rr-tiktok" aria-hidden="true"></i> TikTok</a></li>
              <li><a href="https://www.instagram.com/luminar.2023/" target="_blank" rel="noopener"><i class="fi fi-rr-instagram" aria-hidden="true"></i> Instagram</a></li>
            </ul>
          </div>
        </div>
        <div class="footer__bottom"><p>&copy; ${new Date().getFullYear()} Luminar. Todos los derechos reservados.</p></div>
      </div>`;
  }

  function arrancar() { iniciar(); if (/Cliente(\/|$)/.test(location.pathname)) pintarPie(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();
})();
