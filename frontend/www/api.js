/* Cliente de la API central. Sin dependencias.
   La URL base se configura por despliegue en `config.js` de cada frontend
   mediante `window.MUNICIPAL_API_BASE` (vacío = mismo origen, `/api`).
   Ningún dominio de laboratorio está fijo en esta lógica. */
(function () {
  'use strict';

  var BASE = (window.MUNICIPAL_API_BASE || '').replace(/\/+$/, '');
  var CSRF_KEY = 'municipal_csrf';

  function url(path) {
    return BASE + '/api' + path;
  }

  function getCsrf() {
    try {
      return sessionStorage.getItem(CSRF_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function setCsrf(token) {
    if (!token) return;
    try {
      sessionStorage.setItem(CSRF_KEY, token);
    } catch (e) { /* sin almacenamiento persistente: la sesión sigue en cookie */ }
  }

  function clearCsrf() {
    try {
      sessionStorage.removeItem(CSRF_KEY);
    } catch (e) { /* noop */ }
  }

  var SAFE = { GET: 1, HEAD: 1, OPTIONS: 1 };

  async function request(method, path, options) {
    options = options || {};
    // Solo cabeceras permitidas por el backend (allowedHeaders): Content-Type y X-CSRF-Token.
    // No agregar otras (p. ej. X-Requested-With): el preflight las rechazaría.
    var headers = {};
    if (!SAFE[method] && getCsrf()) headers['X-CSRF-Token'] = getCsrf();
    var init = { method: method, headers: headers, credentials: 'include' };
    if (options.form) {
      // multipart (adjuntos): el navegador pone el Content-Type con el borde.
      init.body = options.form;
    } else if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    var res = await fetch(url(path), init);
    var data = null;
    var text = await res.text();
    if (text) {
      try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
    }
    if (!res.ok) {
      var err = new Error((data && data.error && data.error.message) || ('Error ' + res.status));
      err.status = res.status;
      err.code = data && data.error && data.error.code;
      err.details = data && data.error && data.error.details;
      throw err;
    }
    return data;
  }

  window.MunicipalAPI = {
    base: BASE || '(mismo origen)',
    url: url,
    get: function (path) { return request('GET', path); },
    post: function (path, body) { return request('POST', path, { body: body }); },
    patch: function (path, body) { return request('PATCH', path, { body: body }); },
    upload: function (path, form) { return request('POST', path, { form: form }); },
    setCsrf: setCsrf,
    clearCsrf: clearCsrf,
  };
})();
