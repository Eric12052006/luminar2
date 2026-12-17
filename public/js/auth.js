// auth.js: registro e inicio de sesión
class AuthController {
    constructor() {
        this.API_ROUTES = {
            register: '/api/user',
            login: '/api/user/login',
            login2fa: '/api/user/login/2fa',
            createClient: '/api/client' // Ruta para crear cliente
        };

        this.REDIRECT_ROUTES = {
            1: '/indexCliente',
            2: '/panel',
            3: '/panel'
        };

        this.EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        // 8 a 128 caracteres con letras y números; los símbolos están permitidos.
        this.PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/;

        // Ticket de cinco minutos que entrega el servidor cuando la cuenta pide un segundo paso; nunca se guarda en el navegador.
        this.ticket2fa = null;

        document.addEventListener('DOMContentLoaded', () => this.initializeEventListeners());
    }

    initializeEventListeners() {
        const container = document.getElementById('container');
        const registerForm = document.getElementById('register-form');
        const loginForm = document.getElementById('login-form');
        if (!container || !registerForm || !loginForm) return;

        // Logo de la marca
        const marca = document.getElementById('marca');
        if (marca && window.LogoLuminar) marca.append(window.LogoLuminar({ grande: true }));

        // Cambiar entre inicio de sesión y registro (panel deslizante o enlaces en móvil)
        const mostrar = (registro, enfocar) => {
            container.classList.toggle('active', registro);
            if (enfocar) {
                const campo = document.getElementById(registro ? 'register-nombre' : 'login-email');
                if (campo) setTimeout(() => campo.focus(), 50);
            }
        };
        document.getElementById('signUp')?.addEventListener('click', () => mostrar(true, true));
        document.getElementById('signIn')?.addEventListener('click', () => mostrar(false, true));
        document.querySelectorAll('[data-ir]').forEach((boton) => {
            boton.addEventListener('click', () => mostrar(boton.dataset.ir === 'register', true));
        });

        // Mostrar u ocultar contraseña
        document.querySelectorAll('.toggle-password').forEach((boton) => {
            boton.addEventListener('click', () => {
                const campo = document.getElementById(boton.dataset.toggleFor);
                const visible = campo.type === 'password';
                campo.type = visible ? 'text' : 'password';
                boton.textContent = visible ? 'Ocultar' : 'Mostrar';
                boton.setAttribute('aria-pressed', String(visible));
                boton.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
            });
        });

        // Quitar el error de un campo apenas la persona lo corrige
        document.querySelectorAll('.container input').forEach((campo) => {
            const limpiar = () => this.clearFieldError(campo.id);
            campo.addEventListener('input', limpiar);
            campo.addEventListener('change', limpiar);
        });

        registerForm.addEventListener('submit', (e) => this.handleRegister(e));
        loginForm.addEventListener('submit', (e) => this.handleLogin(e));
        document.getElementById('login-volver')?.addEventListener('click', () => {
            document.getElementById('login-password').value = '';
            this.mostrarPaso(1);
            this.showNotice('login', '', 'error');
            document.getElementById('login-email').focus();
        });
    }

    // ---------- Mensajes ----------
    showFieldError(id, message) {
        const input = document.getElementById(id);
        const error = document.getElementById(`${id}-error`);
        if (input) input.setAttribute('aria-invalid', 'true');
        if (error) {
            error.textContent = message;
            error.hidden = false;
        }
    }

    clearFieldError(id) {
        const input = document.getElementById(id);
        const error = document.getElementById(`${id}-error`);
        if (input) input.removeAttribute('aria-invalid');
        if (error) {
            error.textContent = '';
            error.hidden = true;
        }
    }

    showNotice(formPrefix, message, type) {
        const aviso = document.getElementById(`${formPrefix}-aviso`);
        if (!aviso) return;
        aviso.textContent = message;
        aviso.className = `aviso aviso--${type}`;
        aviso.hidden = !message;
    }

    // Marca los errores, enfoca el primer campo con problema y devuelve true si todo está bien.
    applyErrors(errors) {
        const ids = Object.keys(errors);
        ids.forEach((id) => this.showFieldError(id, errors[id]));
        if (ids.length) document.getElementById(ids[0]).focus();
        return ids.length === 0;
    }

    setBusy(buttonId, busy, busyText) {
        const boton = document.getElementById(buttonId);
        if (!boton) return;
        if (busy) {
            boton.dataset.texto = boton.textContent;
            boton.textContent = busyText;
        } else if (boton.dataset.texto) {
            boton.textContent = boton.dataset.texto;
        }
        boton.disabled = busy;
    }

    async readJson(response) {
        try {
            return await response.json();
        } catch (_) {
            return {};
        }
    }

    // ---------- Validación ----------
    validateRegister(v) {
        const errors = {};
        if (v.nombre.length < 2) errors['register-nombre'] = 'Escribe tu nombre (mínimo 2 letras).';
        if (v.apellido.length < 2) errors['register-apellido'] = 'Escribe tu apellido (mínimo 2 letras).';
        if (!v.correo) errors['register-email'] = 'Escribe tu correo electrónico.';
        else if (!this.EMAIL_REGEX.test(v.correo)) errors['register-email'] = 'El correo no es válido. Ejemplo: nombre@correo.com';
        if (!v.contrasena) errors['register-password'] = 'Escribe una contraseña.';
        else if (!this.PASSWORD_REGEX.test(v.contrasena)) {
            errors['register-password'] = 'Debe tener de 8 a 128 caracteres, con letras y números. Puede llevar símbolos.';
        }
        const digitos = v.telefono.replace(/\D/g, '');
        if (!v.telefono) errors['register-telefono'] = 'Escribe tu teléfono.';
        else if (!/^\+?[\d\s()-]+$/.test(v.telefono) || digitos.length < 7 || digitos.length > 15) {
            errors['register-telefono'] = 'El teléfono no es válido. Usa entre 7 y 15 números.';
        }
        if (!v.direccion) errors['register-direccion'] = 'Escribe tu dirección.';
        else if (v.direccion.length < 5) errors['register-direccion'] = 'La dirección es muy corta. Escríbela completa.';
        if (!v.acepta) errors['register-politicas'] = 'Debes aceptar las políticas para crear tu cuenta';
        return errors;
    }

    // ---------- Registro ----------
    async handleRegister(event) {
        event?.preventDefault();
        const ids = ['nombre', 'apellido', 'email', 'password', 'telefono', 'direccion', 'politicas'];
        ids.forEach((id) => this.clearFieldError(`register-${id}`));
        this.showNotice('register', '', 'error');

        const valores = {
            nombre: document.getElementById('register-nombre').value.trim(),
            apellido: document.getElementById('register-apellido').value.trim(),
            correo: document.getElementById('register-email').value.trim(),
            contrasena: document.getElementById('register-password').value,
            telefono: document.getElementById('register-telefono').value.trim(),
            direccion: document.getElementById('register-direccion').value.trim(),
            acepta: document.getElementById('register-politicas').checked
        };
        if (!this.applyErrors(this.validateRegister(valores))) return;

        const commonData = {
            nombre: valores.nombre,
            apellido: valores.apellido,
            correo_electronico: valores.correo,
            telefono: valores.telefono,
            direccion: valores.direccion
        };
        const userData = {
            ...commonData,
            contrasena: valores.contrasena,
            rol_id: 1, // Cliente por defecto
            estado: 'activo',
            fecha_registro: new Date().toISOString(),
            acepta_politicas: true
        };

        this.setBusy('register', true, 'Creando cuenta...');
        try {
            const userResponse = await fetch(this.API_ROUTES.register, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify(userData)
            });
            const userBody = await this.readJson(userResponse);
            if (!userResponse.ok) {
                throw new Error(userBody.message || 'No pudimos crear tu cuenta. Inténtalo de nuevo.');
            }

            // Con la confirmación de correo activa no hay sesión todavía: la ficha de cliente ya la creó el servidor.
            if (userBody.verificar) {
                this.setBusy('register', false);
                document.getElementById('register-form').reset();
                this.showNotice('register', userBody.message || 'Te enviamos un enlace para confirmar tu correo.', 'ok');
                return;
            }
            // Si el servidor ya creó la ficha de cliente, no se vuelve a crear.
            if (userBody.cliente_id) {
                this.saveUserData(userBody);
                this.handleAuthSuccess('register', userBody, 'Cuenta creada. Te estamos llevando a la tienda...');
                return;
            }
            // Crear el cliente después de la creación del usuario
            const clientResponse = await fetch(this.API_ROUTES.createClient, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'Authorization': `Bearer ${userBody.token}`
                },
                body: JSON.stringify({
                    usuario_id: userBody.usuario_id,
                    ...commonData,
                    fecha_registro: new Date().toISOString()
                })
            });
            const clientBody = await this.readJson(clientResponse);
            if (!clientResponse.ok) {
                throw new Error(clientBody.message || 'Tu cuenta se creó, pero no pudimos guardar tus datos de cliente. Inicia sesión e inténtalo de nuevo.');
            }

            this.saveUserData({ ...userBody, cliente_id: clientBody.cliente_id });
            this.handleAuthSuccess('register', userBody, 'Cuenta creada. Te estamos llevando a la tienda...');
        } catch (error) {
            this.setBusy('register', false);
            this.showNotice('register', this.friendlyMessage(error), 'error');
        }
    }

    // ---------- Inicio de sesión ----------
    async handleLogin(event) {
        event?.preventDefault();
        // Con la verificación en dos pasos, el servidor ya aceptó la contraseña y falta el código.
        if (this.ticket2fa) return this.handleSecondStep();
        ['email', 'password'].forEach((id) => this.clearFieldError(`login-${id}`));
        this.showNotice('login', '', 'error');

        const formData = {
            correo_electronico: document.getElementById('login-email').value.trim(),
            contrasena: document.getElementById('login-password').value
        };

        const errors = {};
        if (!formData.correo_electronico) errors['login-email'] = 'Escribe tu correo electrónico.';
        else if (!this.EMAIL_REGEX.test(formData.correo_electronico)) errors['login-email'] = 'El correo no es válido. Ejemplo: nombre@correo.com';
        if (!formData.contrasena) errors['login-password'] = 'Escribe tu contraseña.';
        if (!this.applyErrors(errors)) return;

        this.setBusy('login', true, 'Entrando...');
        try {
            const response = await fetch(this.API_ROUTES.login, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify(formData)
            });
            const data = await this.readJson(response);
            if (!response.ok) {
                const falla = new Error(data.message || 'Correo o contraseña incorrectos.');
                falla.sinVerificar = Boolean(data.sin_verificar);
                throw falla;
            }

            if (data.requiere_2fa) {
                this.setBusy('login', false);
                this.ticket2fa = data.ticket;
                this.mostrarPaso(2);
                return;
            }

            // El servidor ya devuelve el cliente_id de las cuentas de cliente.
            this.saveUserData(data);
            this.handleAuthSuccess('login', data, 'Inicio de sesión correcto. Entrando...');
        } catch (error) {
            this.setBusy('login', false);
            this.showNotice('login', this.friendlyMessage(error), 'error');
            if (error.sinVerificar) {
                // Quien no confirmó su correo puede pedir otro enlace.
                const aviso = document.getElementById('login-aviso');
                const enlace = document.createElement('a');
                enlace.href = '/verificar-correo?email=' + encodeURIComponent(formData.correo_electronico);
                enlace.textContent = ' Pedir un enlace nuevo';
                aviso.append(enlace);
            }
        }
    }

    // El formulario de ingreso tiene dos pantallas: 1 = correo y contraseña, 2 = código de la verificación en dos pasos.
    mostrarPaso(paso) {
        document.querySelectorAll('#login-form [data-paso]').forEach((nodo) => { nodo.hidden = Number(nodo.dataset.paso) !== paso; });
        document.getElementById('titulo-login').textContent = paso === 2 ? 'Verifica que eres tú' : 'Iniciar sesión';
        const boton = document.getElementById('login');
        boton.textContent = paso === 2 ? 'Verificar' : 'Iniciar sesión';
        delete boton.dataset.texto;
        if (paso === 2) {
            setTimeout(() => document.getElementById('login-codigo').focus(), 50);
        } else {
            this.ticket2fa = null;
            document.getElementById('login-codigo').value = '';
            this.clearFieldError('login-codigo');
        }
    }

    async handleSecondStep() {
        this.clearFieldError('login-codigo');
        this.showNotice('login', '', 'error');
        const codigo = document.getElementById('login-codigo').value.trim();
        if (!this.applyErrors(codigo ? {} : { 'login-codigo': 'Escribe el código de 6 dígitos de tu app, o un código de respaldo.' })) return;

        this.setBusy('login', true, 'Verificando...');
        try {
            const response = await fetch(this.API_ROUTES.login2fa, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ ticket: this.ticket2fa, codigo })
            });
            const data = await this.readJson(response);
            if (!response.ok) {
                const falla = new Error(data.message || 'No se pudo verificar el código.');
                falla.vencido = Boolean(data.vencido);
                throw falla;
            }

            this.saveUserData(data);
            // Quien entra con un código de respaldo debe saber cuántos le quedan.
            if (typeof data.codigos_restantes === 'number') {
                const quedan = data.codigos_restantes === 1 ? 'Te queda 1.' : `Te quedan ${data.codigos_restantes}.`;
                this.handleAuthSuccess('login', data, `Entraste con un código de respaldo. ${quedan} Puedes generar nuevos en «Mi perfil».`, 3500);
            } else {
                this.handleAuthSuccess('login', data, 'Inicio de sesión correcto. Entrando...');
            }
        } catch (error) {
            this.setBusy('login', false);
            // Pasaron más de 5 minutos o cambió la contraseña: hay que empezar de nuevo.
            if (error.vencido) {
                document.getElementById('login-password').value = '';
                this.mostrarPaso(1);
            }
            this.showNotice('login', this.friendlyMessage(error), 'error');
            if (!error.vencido) document.getElementById('login-codigo').focus();
        }
    }

    friendlyMessage(error) {
        // Un fallo de red en fetch llega como TypeError.
        if (error instanceof TypeError) return 'No pudimos conectarnos con el servidor. Revisa tu conexión e inténtalo de nuevo.';
        return error.message;
    }

    saveUserData(data) {
        localStorage.setItem('token', data.token);
        localStorage.setItem('usuario_id', data.usuario_id);
        localStorage.setItem('rol_id', data.rol_id);
        localStorage.setItem('permisos', JSON.stringify(data.permisos || []));
        localStorage.setItem('nombre', data.nombre);
        if (data.cliente_id) {
            localStorage.setItem('cliente_id', data.cliente_id);
        }
    }

    handleAuthSuccess(formPrefix, data, message, demora = 1200) {
        const redirectUrl = this.REDIRECT_ROUTES[data.rol_id];
        if (!redirectUrl) {
            this.setBusy(formPrefix === 'register' ? 'register' : 'login', false);
            this.showNotice(formPrefix, 'Tu cuenta no tiene acceso desde aquí. Contacta a la tienda.', 'error');
            return;
        }
        this.showNotice(formPrefix, message, 'ok');
        setTimeout(() => { window.location.href = redirectUrl; }, demora);
    }
}

// Inicializar el controlador
new AuthController();
