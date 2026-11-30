/* Desarrollo Urbano y Rural: panel y expedientes derivados al área. */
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
      gate = await window.MunicipalAuth.guardArea('DESARROLLO_URBANO_RURAL', ['modules.area.read']);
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
        areas: [{ code: 'DESARROLLO_URBANO_RURAL', name: 'Desarrollo Urbano y Rural' }],
      });
      else await viewPanel(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewPanel(view) {
    var rec = await API.get('/reports/records-summary?areaCode=DESARROLLO_URBANO_RURAL');
    view.innerHTML = '<div class="card"><h1>Desarrollo Urbano y Rural</h1></div>' +
      '<div class="grid-3">' +
      '<div class="stat-card-mini stat-card-mini--blue"><div class="value">' + rec.total + '</div><div class="label">Expedientes totales</div></div>' +
      '<div class="stat-card-mini stat-card-mini--orange"><div class="value">' + rec.pending + '</div><div class="label">Expedientes pendientes</div></div>' +
      '<div class="stat-card-mini stat-card-mini--green"><div class="value">' + rec.attended + '</div><div class="label">Expedientes atendidos</div></div>' +
      '</div>';
  }

  async function viewRecords(view) {
    var data = await API.get('/records?areaCode=DESARROLLO_URBANO_RURAL&page=1&pageSize=20');
    view.innerHTML = '<div class="card"><h1>Expedientes del área</h1><div id="msg"></div><table>' +
      '<tr><th>Número</th><th>Asunto</th><th>Estado</th><th></th></tr>' +
      data.items.map(function (r) {
        return '<tr><td><a href="#/expediente?numero=' + encodeURIComponent(r.number) + '">' + UI.esc(r.number) + '</a></td><td>' + UI.esc(r.subject) + '</td><td>' +
          UI.statusBadge(r.status) + '</td><td>' +
          (r.status === 'DERIVADO' ? '<a href="#" data-rec="' + UI.esc(r.number) + '">Recibir</a>'
            : r.status === 'PENDIENTE' ? '<a href="#" data-start="' + UI.esc(r.number) + '">Iniciar trámite</a>' : '') + '</td></tr>';
      }).join('') + '</table></div>';
    view.querySelectorAll('a[data-start]').forEach(function (a) {
      a.addEventListener('click', async function (e) {
        e.preventDefault();
        try {
          await API.post('/records/' + encodeURIComponent(a.getAttribute('data-start')) + '/status', { to: 'EN_TRAMITE' });
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    });
    view.querySelectorAll('a[data-rec]').forEach(function (a) {
      a.addEventListener('click', async function (e) {
        e.preventDefault();
        try {
          await API.post('/records/' + encodeURIComponent(a.getAttribute('data-rec')) + '/reception', {});
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    });
  }

  document.addEventListener('DOMContentLoaded', main);
})();
