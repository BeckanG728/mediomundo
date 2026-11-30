/* Sesión y navegación común. Sin dependencias. */
(function () {
  'use strict';

  function areaName() {
    return document.body.getAttribute('data-area') || 'Municipalidad';
  }

  async function me() {
    var data = await window.MunicipalAPI.get('/auth/me');
    if (data.csrfToken) window.MunicipalAPI.setCsrf(data.csrfToken);
    return data.user;
  }

  async function login(username, password) {
    var data = await window.MunicipalAPI.post('/auth/login', { username: username, password: password });
    if (data.csrfToken) window.MunicipalAPI.setCsrf(data.csrfToken);
    return data.user;
  }

  async function logout() {
    try { await window.MunicipalAPI.post('/auth/logout', {}); } catch (e) { /* sesión ya inválida */ }
    window.MunicipalAPI.clearCsrf();
    // Tras cerrar sesión se vuelve al login único del portal principal.
    window.location.href = principalLoginUrl();
  }

  function toLogin() {
    window.location.href = 'login.html';
  }

  // URL del login único (portal principal). En el principal es local;
  // en las áreas se configura por despliegue (MUNICIPAL_PRINCIPAL_URL).
  function principalLoginUrl() {
    var base = (window.MUNICIPAL_PRINCIPAL_URL || '').replace(/\/+$/, '');
    return base ? base + '/login.html' : 'login.html';
  }

  function portalUrl() {
    var base = (window.MUNICIPAL_PRINCIPAL_URL || '').replace(/\/+$/, '');
    return base ? base + '/index.html' : 'index.html';
  }

  // Exige sesión; si debe cambiar la clave, solo permite la pantalla de cambio.
  async function requireAuth() {
    var user;
    try {
      user = await me();
    } catch (err) {
      toLogin();
      throw err;
    }
    if (user.mustChangePassword && !window.ALLOW_PASSWORD_CHANGE) {
      sessionStorage.setItem('municipal_must_change', '1');
      toLogin();
      throw new Error('Cambio de contraseña requerido');
    }
    return user;
  }

  function hasAny(user, perms) {
    return perms.some(function (p) { return user.permissions.indexOf(p) >= 0; });
  }

  // Guardia para los frontends de área (sin login propio):
  // - Sin sesión válida -> login único del principal (con ?next= para volver).
  // - Debe cambiar clave -> login del principal (ahí vive el cambio).
  // - Con sesión pero sin acceso al área -> { denied: true } (la app muestra
  //   acceso denegado con enlace al portal, sin bucles de redirección).
  // El acceso combina asignación al área (user_areas) con permisos operativos.
  async function guardArea(areaCodeOrCodes, entryPerms) {
    var user;
    try {
      user = await me();
    } catch (err) {
      window.location.href = principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href);
      throw err;
    }
    if (user.mustChangePassword) {
      sessionStorage.setItem('municipal_must_change', '1');
      window.location.href = principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href);
      throw new Error('Cambio de contraseña requerido');
    }
    var codes = Array.isArray(areaCodeOrCodes) ? areaCodeOrCodes : [areaCodeOrCodes];
    var member = user.areas && user.areas.some(function (a) { return codes.indexOf(a.code) >= 0; });
    var perms = entryPerms || [];
    // Si se exigen permisos de entrada, se requiere pertenencia AL área Y permiso (defensa en
    // profundidad visual; la barrera real es el backend). Sin permisos exigidos, basta pertenencia.
    if (perms.length > 0) {
      if (!member || !hasAny(user, perms)) {
        return { denied: true, user: user };
      }
    } else if (!member) {
      return { denied: true, user: user };
    }
    return { denied: false, user: user };
  }

  function accessDeniedCard() {
    return '<div class="card"><h1>Acceso denegado</h1>' +
      '<p>Su usuario no tiene acceso a esta área.</p>' +
      '<p><a class="btn" href="' + portalUrl() + '">Volver al portal principal</a></p></div>';
  }

  function renderShell(user, links) {
    // El contenido permanece oculto hasta que la sesión fue validada.
    var main = document.querySelector('main');
    if (main) main.removeAttribute('hidden');
    var header = document.getElementById('topbar');
    if (header) {
      var visibleLinks = (links || []).filter(function (l) { return !l.perms || hasAny(user, l.perms); });
      header.innerHTML =
        '<div class="navbar">' +
          '<div class="navbar-brand">' +
            '<span class="brand">Medio Mundo · Végueta</span>' +
            '<span class="area-tag">' + escapeHtml(areaName()) + '</span>' +
          '</div>' +
          '<button type="button" class="nav-toggle" id="nav-toggle" aria-label="Menú" aria-expanded="false" aria-controls="nav-links">' +
            '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>' +
          '</button>' +
          '<div class="nav-links" id="nav-links" data-open="false">' +
            '<div class="nav-sections">' +
              visibleLinks.map(function (l) { return '<a href="' + l.href + '">' + escapeHtml(l.label) + '</a>'; }).join('') +
            '</div>' +
            '<div class="nav-user">' +
              '<span class="user-name">' + escapeHtml(user.fullName) + '</span>' +
              '<span class="user-role">' + escapeHtml(user.role.code) + '</span>' +
              '<button type="button" class="secondary" id="btn-logout">Salir</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      document.getElementById('btn-logout').addEventListener('click', logout);
      var toggle = document.getElementById('nav-toggle');
      var panel = document.getElementById('nav-links');
      function setOpen(open) {
        panel.setAttribute('data-open', open ? 'true' : 'false');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      toggle.addEventListener('click', function () {
        setOpen(panel.getAttribute('data-open') !== 'true');
      });
      var sectionLinks = header.querySelectorAll('.nav-sections a');
      sectionLinks.forEach(function (a) {
        if (a.getAttribute('href') === window.location.hash || (a.getAttribute('href') === '#/' && !window.location.hash)) {
          a.classList.add('active');
        }
        a.addEventListener('click', function () {
          sectionLinks.forEach(function (x) { x.classList.remove('active'); });
          a.classList.add('active');
          setOpen(false);
        });
      });
    }
    var foot = document.getElementById('year');
    if (foot) foot.textContent = new Date().getFullYear();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  window.MunicipalAuth = {
    me: me, login: login, logout: logout,
    requireAuth: requireAuth, hasAny: hasAny, renderShell: renderShell,
    areaName: areaName, escapeHtml: escapeHtml,
    guardArea: guardArea, accessDeniedCard: accessDeniedCard,
    principalLoginUrl: principalLoginUrl, portalUrl: portalUrl,
  };
})();
