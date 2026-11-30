/* Desarrollo Humano y Programas Sociales: panel y expedientes del área. */
(function () {
  'use strict';

  var UI = window.MunicipalUI;
  var API = window.MunicipalAPI;
  var user = null;

  var LINKS = [
    { href: '#/', label: 'Panel' },
    { href: '#/expedientes', label: 'Expedientes del área' },
    { href: '#/tramites', label: 'Trámites', perms: ['catalog.write'] },
  ];

  async function main() {
    // Sin login propio: sesión del portal principal + acceso al área.
    var gate;
    try {
      gate = await window.MunicipalAuth.guardArea('DESARROLLO_HUMANO_PROGRAMAS_SOCIALES', ['modules.area.read']);
    } catch (e) { return; }
    user = gate.user;
    window.MunicipalAuth.renderShell(user, LINKS);
    if (gate.denied) {
      document.getElementById('view').innerHTML = window.MunicipalAuth.accessDeniedCard();
      return;
    }
    window.addEventListener('hashchange', render);
    await render();
  }

  async function render() {
    var view = document.getElementById('view');
    var route = window.location.hash || '#/';
    try {
      if (route.indexOf('#/expediente?numero=') === 0) {
        await window.MunicipalRecordDetail.render(view, decodeURIComponent(route.split('=')[1]), user, 'full');
      } else if (route === '#/expedientes') await viewRecords(view);
      else if (route === '#/tramites') await window.MunicipalCatalogAdmin.render(view, user, {
        areas: [{ code: 'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES', name: 'Desarrollo Humano y Programas Sociales' }],
      });
      else await viewPanel(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewRecords(view) {
    var data = await API.get('/records?areaCode=DESARROLLO_HUMANO_PROGRAMAS_SOCIALES&page=1&pageSize=20');
    view.innerHTML = '<div class="card"><h1>Expedientes del área</h1><table>' +
      '<tr><th>Número</th><th>Asunto</th><th>Estado</th></tr>' +
      data.items.map(function (r) {
        return '<tr><td><a href="#/expediente?numero=' + encodeURIComponent(r.number) + '">' + UI.esc(r.number) + '</a></td><td>' +
          UI.esc(r.subject) + '</td><td>' + UI.statusBadge(r.status) + '</td></tr>';
      }).join('') + '</table></div>';
  }

  async function viewPanel(view) {
    var rep = await API.get('/reports/records-summary?areaCode=DESARROLLO_HUMANO_PROGRAMAS_SOCIALES');
    view.innerHTML = '<div class="card"><h1>Desarrollo Humano y Programas Sociales</h1></div>' +
      '<div class="grid-3">' +
      '<div class="stat-card-mini stat-card-mini--blue"><div class="value">' + rep.total + '</div><div class="label">Expedientes totales</div></div>' +
      '<div class="stat-card-mini stat-card-mini--orange"><div class="value">' + rep.pending + '</div><div class="label">Expedientes pendientes</div></div>' +
      '<div class="stat-card-mini stat-card-mini--green"><div class="value">' + rep.attended + '</div><div class="label">Expedientes atendidos</div></div>' +
      '</div>';
  }

  document.addEventListener('DOMContentLoaded', main);
})();
