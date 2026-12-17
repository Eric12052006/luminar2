// Vista de cliente para administrador y vendedor: pueden recorrer la tienda como la ve la clientela,
// pero no comprar (las ventas se registran desde "Nueva venta" en el panel).
(function () {
  const rol = Number(localStorage.getItem('rol_id'));
  if (rol !== 2 && rol !== 3) return; // un cliente normal no ve nada distinto

  // Contadores del carrito y la lista de deseos: el personal no tiene cliente, así que se responden en cero.
  const fetchOriginal = window.fetch;
  window.fetch = function (entrada) {
    const direccion = String((entrada && entrada.url) || entrada);
    if (/\/api\/(cart|wishlist)\/[^?]*\/(null|undefined)$/.test(direccion) || /\/api\/(cart|wishlist)\/(cliente|count)\/(null|undefined)$/.test(direccion)) {
      return Promise.resolve(new Response(JSON.stringify({ count: 0, total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return fetchOriginal.apply(this, arguments);
  };

  function aviso(texto) {
    const nodo = document.createElement('div');
    nodo.textContent = texto;
    nodo.setAttribute('role', 'status');
    nodo.style.cssText = 'position:fixed;left:50%;bottom:1.5rem;transform:translateX(-50%);background:#2B1B24;color:#fff;padding:.7rem 1.1rem;border-radius:8px;z-index:3000;font:500 .9rem Poppins,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)';
    document.body.append(nodo);
    setTimeout(() => nodo.remove(), 3500);
  }

  document.addEventListener('DOMContentLoaded', function () {
    // Franja superior con la salida al panel.
    const franja = document.createElement('div');
    franja.style.cssText = 'position:sticky;top:0;z-index:2500;display:flex;gap:1rem;align-items:center;justify-content:center;flex-wrap:wrap;padding:.55rem 1rem;background:#2B1B24;color:#fff;font:500 .85rem Poppins,sans-serif';
    const texto = document.createElement('span');
    texto.textContent = 'Vista de cliente: así ve la tienda tu clientela. Las compras se registran en Nueva venta.';
    const volver = document.createElement('a');
    volver.href = '/panel';
    volver.textContent = 'Volver al panel';
    volver.style.cssText = 'background:#D6266F;color:#fff;padding:.3rem .8rem;border-radius:8px;text-decoration:none';
    franja.append(texto, volver);
    document.body.prepend(franja);

    // Enlaces que solo tienen sentido para un cliente con cuenta.
    document.querySelectorAll('a[href="/cartCliente"], a[href="/whishlistCliente"], a[href="/ordersCliente"], a[href="/editarperfilCliente"]').forEach((a) => {
      const item = a.closest('li') || a;
      item.style.display = 'none';
    });
  });

  // Los botones de comprar o guardar en la lista de deseos quedan bloqueados.
  document.addEventListener('click', function (evento) {
    const boton = evento.target.closest('.cart_btn, .wishlist_btn, .add-to-cart-btn, .wishlist-btn, #addToCart, #addToWishlist, [onclick*="AddToCart"], [onclick*="ishlist"]');
    if (!boton) return;
    evento.preventDefault();
    evento.stopImmediatePropagation();
    aviso('En la vista de cliente no se compra. Registra la venta desde Nueva venta.');
  }, true);
})();
