// Plantilla común del panel (administrador y vendedor): menú lateral, encabezado y utilidades.
// Cada pantalla solo declara data-pagina y data-titulo en <body> y pone su contenido dentro de #contenido.
(function () {
  const ROL = { CLIENTE: 1, VENDEDOR: 2, ADMIN: 3 };
  const rol = Number(localStorage.getItem('rol_id'));
  const nombre = localStorage.getItem('nombre') || 'Mi cuenta';

  // Cada página del panel pide un permiso (las que no lo piden las ve cualquier persona del personal).
  const MENU = [
    { id: 'inicio', texto: 'Inicio', icono: 'fa-house', url: '/panel' },
    { id: 'nueva-venta', texto: 'Nueva venta', icono: 'fa-cart-plus', url: '/panel/nueva-venta', permiso: 'ventas.crear' },
    { id: 'ventas', texto: 'Ventas', icono: 'fa-receipt', url: '/panel/ventas', permiso: 'ventas.ver' },
    { id: 'productos', texto: 'Productos', icono: 'fa-shirt', url: '/panel/productos', permiso: 'productos.ver' },
    { id: 'clientes', texto: 'Clientes', icono: 'fa-users', url: '/panel/clientes', permiso: 'clientes.ver' },
    { id: 'usuarios', texto: 'Usuarios', icono: 'fa-user-shield', url: '/panel/usuarios', permiso: 'usuarios.gestionar' },
    { id: 'actividad', texto: 'Actividad', icono: 'fa-clock-rotate-left', url: '/panel/actividad', permiso: 'usuarios.gestionar' },
    { id: 'reportes', texto: 'Reportes', icono: 'fa-chart-line', url: '/panel/reportes', permiso: 'reportes.ver' },
    { id: 'perfil', texto: 'Mi perfil', icono: 'fa-circle-user', url: '/panel/perfil' },
  ];

  // Permisos guardados al iniciar sesión; el servidor es quien decide de verdad y aquí se refrescan al abrir cada página.
  function permisosGuardados() {
    try { const lista = JSON.parse(localStorage.getItem('permisos')); return Array.isArray(lista) ? lista : []; } catch (_) { return []; }
  }
  let permisos = permisosGuardados();
  const tiene = (clave) => permisos.includes(clave);
  // Las pantallas esperan a Panel.listo antes de decidir qué mostrar: se resuelve cuando ya se compararon los permisos
  // guardados con los del servidor. Si la página dejó de estar permitida, nunca se resuelve (la persona ya va de salida).
  let permisosAlDia;
  const listo = new Promise((resolver) => { permisosAlDia = resolver; });

  const pesosFormato = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

  // Crea un elemento con texto seguro: el contenido nunca se interpreta como HTML.
  for (const href of ['/css/logo.css', 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600&family=Parisienne&display=swap']) {
    if (!document.querySelector(`link[href="${href}"]`)) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      document.head.append(l);
    }
  }

  function el(etiqueta, propiedades, ...hijos) {
    const nodo = document.createElement(etiqueta);
    for (const [clave, valor] of Object.entries(propiedades || {})) {
      if (valor == null || valor === false) continue;
      if (clave === 'clase') nodo.className = valor;
      else if (clave === 'texto') nodo.textContent = valor;
      else if (clave.startsWith('on')) nodo.addEventListener(clave.slice(2), valor);
      else nodo.setAttribute(clave, valor === true ? '' : valor);
    }
    for (const hijo of hijos.flat()) if (hijo != null) nodo.append(hijo.nodeType ? hijo : document.createTextNode(String(hijo)));
    return nodo;
  }

  async function pedir(url, opciones = {}) {
    const config = { method: opciones.method || 'GET', headers: {} };
    if (opciones.body !== undefined) {
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(opciones.body);
    }
    const respuesta = await fetch(url, config);
    const datos = await respuesta.json().catch(() => null);
    if (!respuesta.ok) throw new Error((datos && datos.message) || 'No se pudo completar la acción');
    return datos;
  }

  function aviso(texto, tipo) {
    let caja = document.querySelector('.avisos');
    if (!caja) { caja = el('div', { clase: 'avisos', role: 'status' }); document.body.append(caja); }
    const nodo = el('div', { clase: `aviso ${tipo || ''}`, texto });
    caja.append(nodo);
    setTimeout(() => nodo.remove(), 4000);
  }

  function confirmar(texto, etiqueta) {
    return new Promise((resolver) => {
      const ventana = el('dialog', { clase: 'ventana' },
        el('div', { clase: 'ventana__cuerpo' }, el('p', { texto })),
        el('div', { clase: 'ventana__pie' },
          el('button', { clase: 'btn sec', type: 'button', texto: 'Cancelar', onclick: () => { ventana.close(); resolver(false); } }),
          el('button', { clase: 'btn peligro', type: 'button', texto: etiqueta || 'Confirmar', onclick: () => { ventana.close(); resolver(true); } })));
      ventana.addEventListener('close', () => { ventana.remove(); resolver(false); });
      document.body.append(ventana);
      ventana.showModal();
    });
  }

  const CLASE_ESTADO = {
    ok: ['entregada', 'completado', 'completada', 'pagado', 'activo', 'confirmada'],
    espera: ['pendiente', 'en proceso', 'enviada', 'por confirmar'],
    error: ['cancelada', 'inactivo', 'agotado', 'fallido', 'rechazado'],
  };
  function insignia(estado) {
    const texto = String(estado || '—');
    const clave = texto.toLowerCase();
    const clase = Object.keys(CLASE_ESTADO).find((c) => CLASE_ESTADO[c].includes(clave)) || 'info';
    return el('span', { clase: `insignia ${clase}`, texto });
  }

  // Por dónde entra una venta y con qué se paga. Son las mismas listas que usa el servidor (utils/canales.js);
  // una prueba comprueba que coinciden. "web" lo pone el sistema: el personal solo elige los demás.
  const CANALES = { web: 'Web', tienda: 'Tienda', whatsapp: 'WhatsApp', instagram: 'Instagram', telefono: 'Teléfono', otro: 'Otro' };
  const CANALES_DEL_PERSONAL = ['tienda', 'whatsapp', 'instagram', 'telefono', 'otro'];
  const METODOS_PAGO = ['Efectivo', 'Tarjeta', 'Transferencia', 'Nequi', 'Daviplata', 'Contra entrega', 'Otro'];
  // Los pedidos anteriores a los canales no tienen ninguno: se muestran así, no se inventa uno.
  const nombreCanal = (canal) => CANALES[canal] || 'Sin canal';

  // Qué políticas aceptó una persona (la constancia que guarda el servidor). Quien existía antes de ese registro aparece
  // "sin registro": no hay prueba de cuándo aceptó y no se inventa.
  const ORIGEN_CONSENTIMIENTO = { registro: 'al registrarse', mostrador: 'en el mostrador', google: 'con Google' };
  function consentimiento(c) {
    if (!c) return el('span', { clase: 'insignia', texto: 'Sin registro' });
    const donde = ORIGEN_CONSENTIMIENTO[c.origen] || c.origen;
    const nota = `${fecha(c.aceptado_en)} · ${donde}${c.registrado_por ? ` (${c.registrado_por})` : ''}`;
    return el('div', {},
      el('span', { clase: `insignia ${c.vigente ? 'ok' : 'espera'}`, texto: c.vigente ? 'Autorizó' : 'Versión anterior' }),
      el('div', { clase: 'cifra-nota', texto: c.vigente ? nota : `${nota} · políticas del ${c.version}` }));
  }

  // Casilla que marca el personal al crear un cliente en el mostrador: esa persona autorizó el uso de sus datos.
  // El servidor no crea al cliente sin ella y anota quién la confirmó.
  function casillaAutorizacion() {
    const caja = el('input', { type: 'checkbox', id: `autoriza${Math.random().toString(36).slice(2, 7)}` });
    const nodo = el('div', { clase: 'campo ancho' },
      el('label', { clase: 'permiso', for: caja.id }, caja,
        el('span', {}, 'El cliente autoriza el uso de sus datos personales según la ',
          el('a', { href: '/privacy-policy', target: '_blank', rel: 'noopener', texto: 'política de privacidad' }),
          '. Queda anotado quién lo confirmó.')));
    return { nodo, marcada: () => caja.checked };
  }

  function filaVacia(cuerpo, columnas, texto) {
    cuerpo.replaceChildren(el('tr', {}, el('td', { clase: 'vacio', colspan: columnas, texto })));
  }

  function fecha(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  // Fecha con hora, para historiales y registros de actividad.
  function fechaHora(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function construir() {
    const cuerpoPagina = document.body;
    const actual = cuerpoPagina.dataset.pagina;
    const titulo = cuerpoPagina.dataset.titulo || 'Panel';
    const subtitulo = cuerpoPagina.dataset.subtitulo || '';
    const contenido = document.getElementById('contenido');
    document.title = `${titulo} | Luminar`;

    if (!document.querySelector('link[data-fa]')) {
      document.head.append(el('link', { rel: 'stylesheet', href: 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css', 'data-fa': '' }));
    }

    const enlacesDelMenu = () => MENU.filter((m) => !m.permiso || tiene(m.permiso)).map((m) =>
      el('li', {}, el('a', { clase: `menu__enlace${m.id === actual ? ' activo' : ''}`, href: m.url, 'aria-current': m.id === actual ? 'page' : null },
        el('i', { clase: `fa-solid ${m.icono}`, 'aria-hidden': 'true' }), m.texto)));
    const enlaces = enlacesDelMenu();

    const menu = el('aside', { clase: 'menu', id: 'menu', 'aria-label': 'Menú del panel' },
      el('div', { clase: 'menu__logo' },
        el('span', { clase: 'logo-luminar' },
          el('span', { clase: 'logo-luminar__firma', texto: 'Calidad 100%' }),
          el('span', { clase: 'logo-luminar__nombre', texto: 'LUMINAR' })),
        el('small', { texto: rol === ROL.ADMIN ? 'Administración' : 'Panel' })),
      el('ul', { clase: 'menu__lista' }, enlaces),
      el('div', { clase: 'menu__pie' },
        el('a', { clase: 'menu__enlace', href: '/shopCliente' }, el('i', { clase: 'fa-solid fa-store', 'aria-hidden': 'true' }), 'Ver tienda'),
        el('div', { clase: 'menu__usuario' },
          el('span', { clase: 'avatar', texto: nombre.charAt(0).toUpperCase() }),
          el('div', {}, nombre, el('small', { texto: rol === ROL.ADMIN ? 'Administrador' : 'Personal' }))),
        el('button', { clase: 'btn sec', type: 'button', 'data-cerrar-sesion': '' }, el('i', { clase: 'fa-solid fa-right-from-bracket', 'aria-hidden': 'true' }), 'Cerrar sesión')));

    const barra = el('header', { clase: 'barra' },
      el('button', { clase: 'btn sec sm barra__menu', type: 'button', 'aria-label': 'Abrir menú', 'aria-controls': 'menu', 'aria-expanded': 'false', onclick: () => alternarMenu() }, el('i', { clase: 'fa-solid fa-bars' })),
      el('div', {}, el('h1', { texto: titulo }), subtitulo ? el('p', { texto: subtitulo }) : null),
      el('div', { clase: 'barra__acciones', id: 'barra-acciones' }));

    // Menú lateral en pantallas pequeñas: se abre con las tres líneas y se cierra con el fondo, Escape o al elegir una página.
    const fondo = el('div', { clase: 'menu-fondo', onclick: () => alternarMenu(false) });
    function alternarMenu(abrir) {
      const abierto = abrir === undefined ? !menu.classList.contains('abierto') : abrir;
      menu.classList.toggle('abierto', abierto);
      fondo.classList.toggle('visible', abierto);
      const boton = document.querySelector('.barra__menu');
      if (boton) boton.setAttribute('aria-expanded', abierto ? 'true' : 'false');
      if (abierto) menu.querySelector('a, button').focus();
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') alternarMenu(false); });
    menu.addEventListener('click', (e) => { if (e.target.closest('a')) alternarMenu(false); });
    window.addEventListener('resize', () => { if (window.innerWidth > 900) alternarMenu(false); });

    const cuerpo = el('div', { clase: 'cuerpo' }, barra, contenido);
    contenido.classList.add('contenido');
    contenido.id = 'contenido';
    cuerpoPagina.prepend(menu, fondo, cuerpo);

    // Si el administrador cambió los permisos de esta cuenta, el menú se ajusta y, si la página ya no está permitida, vuelve al inicio.
    fetch('/api/user/yo/permisos').then((r) => (r.ok ? r.json() : null)).then((datos) => {
      if (datos && Array.isArray(datos.permisos) && JSON.stringify(datos.permisos) !== JSON.stringify(permisos)) {
        permisos = datos.permisos;
        localStorage.setItem('permisos', JSON.stringify(permisos));
        menu.querySelector('.menu__lista').replaceChildren(...enlacesDelMenu());
        const pagina = MENU.find((m) => m.id === actual);
        if (pagina && pagina.permiso && !tiene(pagina.permiso)) { window.location.href = '/panel'; return; }
      }
      permisosAlDia();
    }).catch(() => permisosAlDia());
  }

  // Cambia el nombre que muestra el menú lateral sin recargar la página.
  function mostrarNombre(nuevo) {
    const caja = document.querySelector('.menu__usuario');
    if (!caja || !nuevo) return;
    const avatar = caja.querySelector('.avatar');
    if (avatar) avatar.textContent = nuevo.charAt(0).toUpperCase();
    const texto = caja.querySelector('div');
    if (texto && texto.firstChild) texto.firstChild.nodeValue = nuevo;
  }

  window.Panel = { ROL, rol, tiene, listo, el, pedir, mostrarNombre, aviso, confirmar, insignia, filaVacia, fecha, fechaHora, consentimiento, casillaAutorizacion, CANALES, CANALES_DEL_PERSONAL, METODOS_PAGO, nombreCanal, pesos: (n) => pesosFormato.format(Number(n) || 0) };

  if (![ROL.VENDEDOR, ROL.ADMIN].includes(rol)) { window.location.href = '/'; return; } // y listo no se resuelve: la página se va
  construir();
})();
