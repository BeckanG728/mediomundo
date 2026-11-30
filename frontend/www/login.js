/* Lógica de acceso compartida por todos los login.html. */
(function () {
  'use strict';

  var loginForm = document.getElementById('login-form');
  var passwordForm = document.getElementById('password-form');
  var loginError = document.getElementById('login-error');

  var EYE = '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>';
  var EYE_OFF = '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/>';

  function setIcon(btn, show) {
    var svg = btn.querySelector('svg');
    if (!svg) return;
    try {
      svg.innerHTML = show ? EYE_OFF : EYE;
    } catch (e) { /* el icono es decorativo: no debe romper el cambio */ }
  }

  function initToggles() {
    var buttons = document.querySelectorAll('[data-toggle]');
    Array.prototype.forEach.call(buttons, function (btn) {
      btn.addEventListener('click', function () {
        var input = document.getElementById(btn.getAttribute('data-toggle'));
        if (!input) return;
        var show = input.type === 'password';
        var value = input.value;
        try {
          input.type = show ? 'text' : 'password';
        } catch (e) {
          return;
        }
        // Algunos navegadores limpian el valor al cambiar el tipo.
        if (input.value !== value) input.value = value;
        btn.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
        btn.setAttribute('aria-pressed', show ? 'true' : 'false');
        setIcon(btn, show);
        input.focus();
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initToggles);
  } else {
    initToggles();
  }

  function showError(message) {
    if (loginError) {
      loginError.textContent = message;
      loginError.dataset.show = 'true';
    } else {
      window.MunicipalUI.showMessage('msg', 'error', message);
    }
  }

  function clearError() {
    if (loginError) loginError.dataset.show = 'false';
    var box = document.getElementById('msg');
    if (box) box.innerHTML = '';
  }

  function showPasswordForm(message) {
    loginForm.hidden = true;
    passwordForm.hidden = false;
    if (message) window.MunicipalUI.showMessage('msg', 'info', message);
  }

  function requestedNext() {
    var next = new URLSearchParams(window.location.search).get('next');
    if (!next) return null;
    try {
      var target = new URL(next, window.location.href);
      // Con un único sitio, cualquier ruta del mismo origen es válida;
      // los destinos externos se rechazan (anti open-redirect).
      if (target.origin === window.location.origin) return target.href;
    } catch (e) { /* URL inválida: se ignora */ }
    return null;
  }

  function afterLogin() {
    window.location.href = requestedNext() || 'index.html';
  }

  function sessionFlag(name) {
    try {
      return sessionStorage.getItem(name);
    } catch (e) {
      return null;
    }
  }

  function clearSessionFlag(name) {
    try {
      sessionStorage.removeItem(name);
    } catch (e) { /* sin almacenamiento: se ignora */ }
  }

  if (sessionFlag('municipal_must_change') === '1') {
    clearSessionFlag('municipal_must_change');
    showPasswordForm('Debe cambiar su contraseña antes de continuar.');
  }

  loginForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    clearError();
    var btn = loginForm.querySelector('button[type="submit"]');
    var original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Verificando…';
    try {
      var user = await window.MunicipalAuth.login(
        document.getElementById('username').value.trim(),
        document.getElementById('password').value,
      );
      if (user.mustChangePassword) {
        showPasswordForm('Su contraseña es temporal: defina una nueva.');
      } else {
        afterLogin();
      }
    } catch (err) {
      console.error('[login] Detalle técnico:', err);
      if (!err || typeof err.status === 'undefined') {
        // Sin respuesta HTTP: DNS sin resolver, backend apagado o
        // preflight CORS bloqueado. El fetch nunca llegó al servidor.
        var apiBase = (window.MunicipalAPI && window.MunicipalAPI.base) || 'desconocido';
        showError('No se pudo contactar al servidor (' + apiBase + '). Verifique su conexión y que el backend esté en ejecución.');
      } else {
        // Respuesta genérica del servidor (no distingue inexistente, inactiva o
        // bloqueada); el detalle queda en la auditoría interna.
        showError('Usuario o contraseña inválidos.');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });

  passwordForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = passwordForm.querySelector('button[type="submit"]');
    var original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      await window.MunicipalAPI.post('/auth/password', {
        currentPassword: document.getElementById('current').value,
        newPassword: document.getElementById('nueva').value,
      });
      window.MunicipalUI.showMessage('msg', 'ok', 'Contraseña actualizada. Ingrese nuevamente.');
      loginForm.hidden = false;
      passwordForm.hidden = true;
      document.getElementById('username').focus();
    } catch (err) {
      window.MunicipalUI.showMessage('msg', 'error', window.MunicipalUI.errorMessage(err));
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
})();
