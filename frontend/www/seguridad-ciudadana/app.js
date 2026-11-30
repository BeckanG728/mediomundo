/* Seguridad Ciudadana: incidencias, responsables, actuaciones y resultados.
   Información sensible: solo usuarios autorizados del área. */
(function () {
  'use strict';

  var UI = window.MunicipalUI;
  var API = window.MunicipalAPI;
  var user = null;

  var LINKS = [
    { href: '#/', label: 'Panel' },
    { href: '#/incidencias', label: 'Incidencias' },
    { href: '#/nueva', label: 'Nueva incidencia' },
    { href: '#/tramites', label: 'Trámites', perms: ['catalog.write'] },
  ];

  var NEXT = { REGISTRADA: ['EN_ATENCION', 'DESESTIMADA'], EN_ATENCION: ['RESUELTA', 'DESESTIMADA'], RESUELTA: [], DESESTIMADA: [] };

  function nextStatuses(current) {
    var opts = NEXT[current] || [];
    return opts.length ? opts : [current];
  }

  async function main() {
    // Sin login propio: sesión del portal principal + acceso al área.
    var gate;
    try {
      gate = await window.MunicipalAuth.guardArea('SEGURIDAD_CIUDADANA', ['modules.area.read']);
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
    var h = window.location.hash || '#/';
    var numero = null;
    if (h.indexOf('#/incidencia?id=') === 0) numero = h.split('=')[1];
    try {
      if (numero) await viewDetail(view, numero);
      else if (h === '#/incidencias') await viewList(view);
      else if (h === '#/nueva') await viewNew(view);
      else if (h === '#/tramites') await window.MunicipalCatalogAdmin.render(view, user, {
        areas: [{ code: 'SEGURIDAD_CIUDADANA', name: 'Seguridad Ciudadana' }],
      });
      else await viewPanel(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewPanel(view) {
    var rep = await API.get('/reports/modules-summary?areaCode=SEGURIDAD_CIUDADANA');
    var inc = rep.modules.incidents || {};
    view.innerHTML = '<div class="card"><h1>Seguridad Ciudadana</h1>' +
      '<p class="muted">Acceso restringido a personal autorizado.</p></div>' +
      '<div class="grid-3">' +
      '<div class="stat-card-mini stat-card-mini--blue"><div class="value">' + (inc.REGISTRADA || 0) + '</div><div class="label">Registradas</div></div>' +
      '<div class="stat-card-mini stat-card-mini--orange"><div class="value">' + (inc.EN_ATENCION || 0) + '</div><div class="label">En atención</div></div>' +
      '<div class="stat-card-mini stat-card-mini--green"><div class="value">' + (inc.RESUELTA || 0) + '</div><div class="label">Resueltas</div></div>' +
      '</div>';
  }

  async function viewList(view) {
    var data = await API.get('/incidents?page=1&pageSize=20');
    view.innerHTML = '<div class="card"><h1>Incidencias</h1><table>' +
      '<tr><th>Código</th><th>Título</th><th>Clasificación</th><th>Estado</th></tr>' +
      data.items.map(function (i) {
        return '<tr><td><a href="#/incidencia?id=' + i.id + '">' + UI.esc(i.code) + '</a></td><td>' +
          UI.esc(i.title) + '</td><td>' + UI.esc(i.classification) + '</td><td>' + UI.statusBadge(i.status) + '</td></tr>';
      }).join('') + '</table></div>';
  }

  async function viewNew(view) {
    view.innerHTML = '<div class="card"><h1>Nueva incidencia</h1><div id="msg"></div>' +
      '<form id="f-i"><div class="row">' +
      UI.inputRow('Título *', '<input id="i-title" required maxlength="300">') +
      UI.inputRow('Clasificación *', '<select id="i-class"><option>ROBO</option><option>ALTERCADO</option><option>EMERGENCIA</option><option>VIAL</option><option>OTRO</option></select>') +
      UI.inputRow('Prioridad', '<select id="i-prio"><option>BAJA</option><option selected>MEDIA</option><option>ALTA</option></select>') +
      UI.inputRow('Responsable (usuario del área)', '<input id="i-assigned" maxlength="50">') +
      '</div><div class="row">' +
      UI.inputRow('Descripción *', '<textarea id="i-desc" required></textarea>') +
      '</div><button type="submit">Registrar</button></form></div>';
    document.getElementById('f-i').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await API.post('/incidents', {
          title: document.getElementById('i-title').value.trim(),
          classification: document.getElementById('i-class').value,
          priority: document.getElementById('i-prio').value,
          assignedTo: document.getElementById('i-assigned').value.trim() || null,
          description: document.getElementById('i-desc').value.trim(),
        });
        window.location.hash = '#/incidencias';
      } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
    });
  }

  async function viewDetail(view, id) {
    var data = await API.get('/incidents/' + encodeURIComponent(id));
    var i = data.incident;
    view.innerHTML = '<div class="card"><h1>' + UI.esc(i.code) + ' ' + UI.statusBadge(i.status) + '</h1>' +
      '<div id="msg"></div><table>' +
      '<tr><th>Título</th><td>' + UI.esc(i.title) + '</td></tr>' +
      '<tr><th>Clasificación</th><td>' + UI.esc(i.classification) + ' · Prioridad ' + UI.esc(i.priority) + '</td></tr>' +
      '<tr><th>Responsable</th><td>' + UI.esc(i.assignedTo || '—') + '</td></tr>' +
      '<tr><th>Descripción</th><td>' + UI.esc(i.description) + '</td></tr>' +
      (i.result ? '<tr><th>Resultado</th><td>' + UI.esc(i.result) + '</td></tr>' : '') +
      '</table></div>' +
      '<div class="card"><h2>Actuación</h2><form id="f-act"><div class="row">' +
      UI.inputRow('Estado', '<select id="a-status">' + nextStatuses(i.status).map(function (s) {
        return '<option>' + UI.esc(s) + '</option>';
      }).join('') + '</select>') +
      UI.inputRow('Resultado', '<input id="a-result">') +
      UI.inputRow('Nota', '<input id="a-notes">') +
      '</div><button type="submit">Registrar actuación</button></form></div>' +
      '<div class="card"><h2>Historial</h2><table><tr><th>De</th><th>A</th><th>Por</th><th>Nota</th></tr>' +
      data.history.map(function (h) {
        return '<tr><td>' + UI.esc(h.fromStatus || '—') + '</td><td>' + UI.esc(h.toStatus) + '</td><td>' +
          UI.esc(h.changedBy || '') + '</td><td>' + UI.esc(h.notes || '') + '</td></tr>';
      }).join('') + '</table></div>';
    document.getElementById('f-act').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await API.patch('/incidents/' + encodeURIComponent(id), {
          status: document.getElementById('a-status').value,
          result: document.getElementById('a-result').value.trim() || null,
          notes: document.getElementById('a-notes').value.trim() || null,
        });
        await render();
      } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
    });
  }

  document.addEventListener('DOMContentLoaded', main);
})();
