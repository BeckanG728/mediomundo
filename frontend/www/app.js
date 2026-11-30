/* Portal principal: login único + selector/redirección por área.
   Con una sola área operativa se redirige automáticamente; con varias se
   muestra el selector. Las áreas salen de /api/auth/me (roles, permisos y
   asignaciones reales); aquí solo se configuran las URLs por despliegue. */
(function () {
  'use strict';

  var AREAS = [
    { code: 'MESA_DE_PARTES', label: 'Mesa de Partes' },
    { code: 'REGISTRO_CIVIL', label: 'Registro Civil' },
    { code: 'RENTAS', label: 'Rentas y Adm. Tributaria' },
    { code: 'TESORERIA', label: 'Tesorería' },
    { code: 'DESARROLLO_URBANO_RURAL', label: 'Desarrollo Urbano y Rural' },
    { code: 'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES', label: 'Desarrollo Humano y Programas Sociales' },
    { code: 'SEGURIDAD_CIUDADANA', label: 'Seguridad Ciudadana' },
    { code: 'ALCALDIA', label: 'Alcaldía' },
    { code: 'SISTEMAS', label: 'Administración técnica' },
  ];

  // Rutas de cada área dentro del mismo sitio (sin dominios configurables).
  var AREA_PATHS = {
    MESA_DE_PARTES: '/secretaria/',
    REGISTRO_CIVIL: '/secretaria/',
    RENTAS: '/secretaria/',
    TESORERIA: '/administracion/',
    DESARROLLO_URBANO_RURAL: '/desarrollo-urb-rural/',
    DESARROLLO_HUMANO_PROGRAMAS_SOCIALES: '/desarrollo-humano/',
    SEGURIDAD_CIUDADANA: '/seguridad-ciudadana/',
    ALCALDIA: '/alcaldia/',
    SISTEMAS: '/gestion-ti/',
  };

  function areaPath(code) {
    return AREA_PATHS[code] || '';
  }

  async function main() {
    var user;
    try {
      user = await window.MunicipalAuth.requireAuth();
    } catch (e) { return; }
    window.MunicipalAuth.renderShell(user, []);
    var mine = (user.areas || []).map(function (a) { return a.code; });
    var allowed = AREAS.filter(function (a) { return mine.indexOf(a.code) >= 0 && areaPath(a.code); });
    var params = new URLSearchParams(window.location.search);
    // Una sola área operativa -> redirección automática (salvo ?portal=1 o ?next=).
    if (allowed.length === 1 && params.get('portal') !== '1' && !params.get('next')) {
      window.location.href = areaPath(allowed[0].code);
      return;
    }
    var box = document.getElementById('areas');
    box.innerHTML = allowed.length
      ? allowed.map(function (a) {
        return '<a class="area-link" href="' + areaPath(a.code) + '">' +
          '<span class="area-link-title">' + window.MunicipalUI.esc(a.label) + '</span>' +
          '<span class="area-link-code">' + window.MunicipalUI.esc(a.code.slice(0, 3)) + '</span>' +
          '<span class="area-link-cta">Abrir área</span></a>';
      }).join('')
      : window.MunicipalUI.alertBox('info', 'Su usuario no tiene áreas asignadas. Contacte al administrador técnico.');
    try {
      var data = await window.MunicipalAPI.get('/records?page=1&pageSize=5');
      document.getElementById('recent').innerHTML = data.items.length
        ? '<table><tr><th>Número</th><th>Asunto</th><th>Estado</th></tr>' + data.items.map(function (r) {
          return '<tr><td>' + window.MunicipalUI.esc(r.number) + '</td><td>' +
            window.MunicipalUI.esc(r.subject) + '</td><td>' + window.MunicipalUI.statusBadge(r.status) + '</td></tr>';
        }).join('') + '</table>'
        : '<p class="muted">Sin expedientes visibles.</p>';
    } catch (err) {
      document.getElementById('recent').innerHTML = window.MunicipalUI.alertBox('info', 'Sin acceso a expedientes.');
    }
  }

  document.addEventListener('DOMContentLoaded', main);
})();
