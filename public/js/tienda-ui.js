// Piezas comunes de la tienda: avisos, selector de talla y color, cantidad y estrellas.
// Se usan igual en la tienda, el detalle, la lista de deseos y el carrito.
(function () {
  const pesosFormato = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

  function el(etiqueta, props, ...hijos) {
    const nodo = document.createElement(etiqueta);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'clase') nodo.className = v;
      else if (k === 'texto') nodo.textContent = v;
      else if (k.startsWith('on')) nodo.addEventListener(k.slice(2), v);
      else nodo.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat()) if (h != null) nodo.append(h.nodeType ? h : document.createTextNode(String(h)));
    return nodo;
  }

  // Aviso que dice qué pasó: "Vestido Aurora se añadió al carrito". tipo: ok | error | info
  function aviso(texto, tipo, enlace) {
    let caja = document.querySelector('.t-avisos');
    if (!caja) { caja = el('div', { clase: 't-avisos', role: 'status', 'aria-live': 'polite' }); document.body.append(caja); }
    const nodo = el('div', { clase: `t-aviso ${tipo || 'ok'}` },
      el('span', { clase: 't-aviso__icono', 'aria-hidden': 'true', texto: tipo === 'error' ? '!' : '✓' }),
      el('span', { texto }),
      enlace ? el('a', { href: enlace.url, texto: enlace.texto }) : null);
    caja.append(nodo);
    setTimeout(() => { nodo.classList.add('sale'); setTimeout(() => nodo.remove(), 250); }, 3800);
  }

  // Botones tipo "chip" para elegir talla o color. Devuelve { nodo, valor() }.
  // Cada opción es un texto o { valor, agotado }: las agotadas se ven apagadas y no se pueden elegir.
  function chips(opciones, inicial, alCambiar, nombre) {
    const lista = (opciones || [])
      .map((o) => (o && typeof o === 'object' ? { valor: String(o.valor).trim(), agotado: Boolean(o.agotado) } : { valor: String(o).trim(), agotado: false }))
      .filter((o) => o.valor);
    const libres = lista.filter((o) => !o.agotado);
    const valida = (v) => lista.some((o) => o.valor === v && !o.agotado);
    let actual = valida(inicial) ? inicial : (libres[0] || lista[0] || { valor: '' }).valor;
    const grupo = el('div', { clase: 't-chips', role: 'radiogroup', 'aria-label': nombre || 'Opciones' });
    const pintar = () => grupo.querySelectorAll('.t-chip').forEach((b) => {
      const activo = b.dataset.valor === actual;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-checked', activo ? 'true' : 'false');
    });
    for (const o of lista) {
      grupo.append(el('button', {
        clase: 't-chip' + (o.agotado ? ' agotada' : ''), type: 'button', role: 'radio', 'data-valor': o.valor, texto: o.valor,
        disabled: o.agotado, title: o.agotado ? 'Agotada' : null,
        onclick: () => { actual = o.valor; pintar(); if (alCambiar) alCambiar(o.valor); },
      }));
    }
    if (!lista.length) grupo.append(el('span', { clase: 't-chips__vacio', texto: 'Única' }));
    pintar();
    // Cambia la opción marcada sin avisar (para volver atrás si el servidor rechazó el cambio).
    const poner = (v) => { if (valida(v)) { actual = v; pintar(); } };
    return { nodo: grupo, valor: () => actual, poner };
  }

  // Las tallas de una prenda con su disponibilidad, y las unidades que quedan de una talla.
  function opcionesTalla(p) {
    const variantes = (p.Variantes || []).filter((v) => v.talla);
    if (variantes.length) return variantes.map((v) => ({ valor: v.talla, agotado: v.stock < 1 }));
    return String(p.talla || '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  function stockDeTalla(p, talla) {
    if (!Array.isArray(p.Variantes)) return Number(p.cantidad_stock) || 0;
    const v = p.Variantes.find((x) => x.talla === (talla || ''));
    return v ? v.stock : 0;
  }

  // Las fotos de una prenda en orden, cada una con su color (null = sirve para cualquier color). Si la prenda no tiene fotos
  // por color, usa su foto principal (o la lista antigua de fotos guardada como texto).
  function fotosDe(p) {
    if (!p) return [];
    const filas = Array.isArray(p.Fotos) ? p.Fotos.slice().sort((a, b) => (a.orden - b.orden) || (a.foto_id - b.foto_id)) : [];
    if (filas.length) return filas.map((f) => ({ ruta: f.ruta, color: f.color || null }));
    const valor = String(p.imagenes || '').trim();
    let rutas = valor ? [valor] : [];
    if (valor.startsWith('[')) { try { rutas = JSON.parse(valor); } catch (_) { rutas = []; } }
    return rutas.filter((r) => typeof r === 'string' && r).map((ruta) => ({ ruta, color: null }));
  }
  // Las fotos que se ven al elegir un color: la de ese color (cada color lleva una sola foto). Si ese color no tiene foto
  // propia, se ven las que sirven para todos los colores; y si la prenda solo tiene fotos de otros colores, esas.
  function fotosParaColor(p, color) {
    const todas = fotosDe(p);
    const buscado = String(color || '').trim().toLowerCase();
    const propias = buscado ? todas.filter((f) => f.color && f.color.toLowerCase() === buscado) : [];
    const generales = todas.filter((f) => !f.color);
    // Cada color lleva una sola foto: si una prenda de antes tiene dos del mismo color, solo se ve la primera.
    if (propias.length) return propias.slice(0, 1);
    return generales.length ? generales : todas;
  }
  // La primera foto que se ve con ese color, o '' si la prenda no tiene fotos.
  function fotoParaColor(p, color) {
    const fotos = fotosParaColor(p, color);
    return fotos.length ? fotos[0].ruta : '';
  }

  // Selector de cantidad con - y +.
  function cantidad(inicial, maximo, alCambiar) {
    let limite = maximo;
    const tope = () => Math.max(1, Number(limite) || 99);
    const entrada = el('input', { type: 'number', min: 1, max: tope(), value: inicial || 1, 'aria-label': 'Cantidad' });
    const menos = el('button', { type: 'button', 'aria-label': 'Quitar una unidad', texto: '−' });
    const mas = el('button', { type: 'button', 'aria-label': 'Añadir una unidad', texto: '+' });
    const refrescar = () => {
      const n = Number(entrada.value) || 1;
      menos.disabled = n <= 1;
      mas.disabled = n >= tope();
      mas.title = mas.disabled ? `Máximo disponible: ${tope()}` : '';
    };
    const poner = (n) => {
      entrada.value = Math.min(Math.max(1, Math.round(n) || 1), tope());
      refrescar();
      if (alCambiar) alCambiar(Number(entrada.value));
    };
    entrada.addEventListener('change', () => poner(Number(entrada.value) || 1));
    menos.addEventListener('click', () => poner(Number(entrada.value) - 1));
    mas.addEventListener('click', () => poner(Number(entrada.value) + 1));
    const nodo = el('div', { clase: 't-cantidad' }, menos, entrada, mas);
    refrescar();
    // Cambia el máximo (por ejemplo al elegir otra talla) y ajusta la cantidad si se pasa.
    const maximoNuevo = (n) => { limite = n; poner(Number(entrada.value) || 1); };
    return { nodo, valor: () => Number(entrada.value) || 1, poner, maximo: maximoNuevo };
  }

  // Estrellas de 0 a 5 (admite medias en la vista, no en la entrada).
  function estrellas(valor) {
    const lleno = Math.round(Number(valor) || 0);
    return el('span', { clase: 't-estrellas', role: 'img', 'aria-label': `${valor || 0} de 5 estrellas` },
      [1, 2, 3, 4, 5].map((i) => el('span', { clase: i <= lleno ? 'on' : '', 'aria-hidden': 'true', texto: '★' })));
  }

  async function pedir(url, opciones = {}) {
    const config = { method: opciones.method || 'GET', headers: {} };
    if (opciones.body !== undefined) { config.headers['Content-Type'] = 'application/json'; config.body = JSON.stringify(opciones.body); }
    const respuesta = await fetch(url, config);
    const datos = await respuesta.json().catch(() => null);
    if (!respuesta.ok) throw new Error((datos && datos.message) || 'No se pudo completar la acción');
    return datos;
  }

  // Mantiene al día los números del carrito y la lista de deseos en la cabecera.
  async function contadores() {
    const id = localStorage.getItem('cliente_id');
    if (!id) return;
    try {
      const [carrito, deseos] = await Promise.all([pedir(`/api/cart/cliente/${id}`), pedir(`/api/wishlist/cliente/${id}`)]);
      const poner = (selector, n) => document.querySelectorAll(selector).forEach((c) => { c.textContent = n; });
      poner(".header__action-btn[href='/cartCliente'] .count", Array.isArray(carrito) ? carrito.length : 0);
      poner(".header__action-btn[href='/whishlistCliente'] .count", Array.isArray(deseos) ? deseos.length : 0);
    } catch (_) { /* si falla, se dejan los números como estaban */ }
  }

  window.Tienda = { el, aviso, chips, opcionesTalla, stockDeTalla, fotosDe, fotosParaColor, fotoParaColor, cantidad, estrellas, pedir, contadores, pesos: (n) => pesosFormato.format(Number(n) || 0) };
})();
