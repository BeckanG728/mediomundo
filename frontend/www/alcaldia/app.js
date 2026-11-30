/* Alcaldía Delegada: panel y supervisión de expedientes (solo lectura). */
(function () {
  'use strict';

  var UI = window.MunicipalUI;
  var API = window.MunicipalAPI;
  var user = null;

  var LINKS = [
    { href: '#/', label: 'Panel' },
    { href: '#/supervision', label: 'Supervisión', perms: ['records.supervise'] },
    { href: '#/tramites', label: 'Trámites', perms: ['catalog.write'] },
  ];

  async function main() {
    // Sin login propio: sesión del portal principal + acceso al área.
    var gate;
    try {
      gate = await window.MunicipalAuth.guardArea('ALCALDIA', ['records.supervise', 'records.read.area']);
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
        await window.MunicipalRecordDetail.render(view, decodeURIComponent(route.split('=')[1]), user, 'readonly');
      } else if (route === '#/supervision') await viewSupervision(view);
      else if (route === '#/tramites') await window.MunicipalCatalogAdmin.render(view, user, {
        areas: [{ code: 'ALCALDIA', name: 'Alcaldía' }],
      });
      else await viewPanel(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewPanel(view) {
    view.innerHTML = '<div class="card"><h1>Alcaldía Delegada</h1>' +
      '<p class="muted">Supervisión dentro de sus permisos. Sin acceso a documentos sensibles.</p></div>';
  }

  async function viewSupervision(view) {
    var data = await API.get('/records?page=1&pageSize=15');
    view.innerHTML = '<div class="card"><h1>Supervisión de expedientes</h1>' +
      '<p class="muted">Vista de lectura; los datos de contacto están reservados.</p><table>' +
      '<tr><th>Número</th><th>Asunto</th><th>Área</th><th>Estado</th></tr>' +
      data.items.map(function (r) {
        return '<tr><td><a href="#/expediente?numero=' + encodeURIComponent(r.number) + '">' + UI.esc(r.number) + '</a></td><td>' + UI.esc(r.subject) + '</td><td>' +
          UI.esc(r.area.code) + '</td><td>' + UI.statusBadge(r.status) + '</td></tr>';
      }).join('') + '</table></div>';
  }

  document.addEventListener('DOMContentLoaded', main);
})();
