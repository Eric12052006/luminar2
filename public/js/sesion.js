// Comportamiento común de las pantallas con sesión: cerrar sesión y volver al inicio si la sesión venció.
(function () {
  function irAlInicio() {
    localStorage.clear();
    window.location.href = '/';
  }

  window.cerrarSesion = async function cerrarSesion() {
    try {
      await fetch('/api/user/logout', { method: 'POST' });
    } catch (_) { /* aunque falle la red, se limpia lo local */ }
    irAlInicio();
  };

  // Cualquier botón marcado con data-cerrar-sesion (o el icono de salida de las pantallas de administración).
  document.addEventListener('click', function (evento) {
    const boton = evento.target.closest('[data-cerrar-sesion], a:has(> .fa-sign-out-alt)');
    if (!boton) return;
    evento.preventDefault();
    window.cerrarSesion();
  });

  // Muestra el nombre de quien tiene la sesión abierta en el menú lateral.
  document.addEventListener('DOMContentLoaded', function () {
    const nombre = localStorage.getItem('nombre');
    if (nombre) document.querySelectorAll('.user-info span').forEach(function (el) { el.textContent = nombre; });
  });

  // Si el servidor responde que no hay sesión, se vuelve al inicio en lugar de dejar la pantalla en blanco.
  const fetchOriginal = window.fetch;
  window.fetch = async function () {
    const respuesta = await fetchOriginal.apply(this, arguments);
    const direccion = String((arguments[0] && arguments[0].url) || arguments[0]);
    if (respuesta.status === 401 && direccion.includes('/api/') && !direccion.includes('/api/user/login')) irAlInicio();
    return respuesta;
  };
})();
