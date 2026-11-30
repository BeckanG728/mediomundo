/* Administración técnica del sistema: usuarios, roles, áreas, catálogo y
   auditoría. Sin acceso al contenido de las áreas (el backend lo impide). */
(function () {
  'use strict';

  var UI = window.MunicipalUI;
  var API = window.MunicipalAPI;
  var user = null;

  var LINKS = [
    { href: '#/', label: 'Panel' },
    { href: '#/usuarios', label: 'Usuarios', perms: ['users.read'] },
    { href: '#/auditoria', label: 'Auditoría', perms: ['audit.read'] },
  ];

  async function main() {
    // Sin login propio: sesión del portal principal + acceso técnico.
    var gate;
    try {
      gate = await window.MunicipalAuth.guardArea('SISTEMAS', ['users.read', 'audit.read']);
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
      if (route === '#/usuarios') await viewUsers(view);
      else if (route === '#/auditoria') await viewAudit(view);
      else await viewPanel(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewPanel(view) {
    var data = await API.get('/roles');
    var roles = data.roles;
    var perms = data.permissions || [];
    var grouped = {};
    perms.forEach(function (p) {
      var module = p.code.split('.')[0];
      (grouped[module] = grouped[module] || []).push(p);
    });
    var head = '<tr><th>Permiso</th>' + roles.map(function (r) {
      return '<th class="text-center">' + UI.esc(r.code) + '<br><span class="muted">' + UI.esc(r.name) + '</span></th>';
    }).join('') + '</tr>';
    var body = Object.keys(grouped).sort().map(function (module) {
      return '<tr><td colspan="' + (roles.length + 1) + '"><strong>' + UI.esc(module) + '</strong></td></tr>' +
        grouped[module].map(function (p) {
          return '<tr><td>' + UI.esc(p.description || p.code) + '<br><span class="muted">' + UI.esc(p.code) + '</span></td>' +
            roles.map(function (r) {
              return '<td class="text-center"><input type="checkbox" disabled' +
                (r.permissions.indexOf(p.code) >= 0 ? ' checked' : '') + '></td>';
            }).join('') + '</tr>';
        }).join('');
    }).join('');
    view.innerHTML = '<div class="card"><h1>Administración técnica</h1>' +
      '<p class="muted">Operaciones privilegiadas y auditadas. Sin acceso al contenido de las áreas.</p>' +
      '<p class="muted">Matriz de solo lectura: los permisos por rol se definen en la configuración del sistema.</p></div>' +
      '<div class="card"><h2>Roles y permisos</h2><div class="table-wrapper"><table class="table-wide">' + head + body + '</table></div></div>';
  }

  async function viewUsers(view) {
    var roles = await API.get('/roles');
    var areas = await API.get('/areas');
    var byRole = {};
    roles.roles.forEach(function (r) { byRole[r.code] = r.allowedAreas || areas.areas.map(function (a) { return a.code; }); });
    var areaNames = {};
    areas.areas.forEach(function (a) { areaNames[a.code] = a.name; });
    view.innerHTML = '<div class="card"><h1>Usuarios</h1><div id="msg"></div>' +
      '<form id="f-u"><div class="row">' +
      UI.inputRow('Usuario *', '<input id="u-name" required pattern="[A-Za-z0-9._-]{3,50}">') +
      UI.inputRow('Nombre completo *', '<input id="u-full" required maxlength="150">') +
      UI.inputRow('Rol *', '<select id="u-role">' + roles.roles.map(function (r) {
        return '<option>' + UI.esc(r.code) + '</option>';
      }).join('') + '</select>') +
      UI.inputRow('Contraseña temporal (≥8) *', '<input id="u-pass" type="password" required minlength="8">') +
      UI.inputRow('Exigir cambio al primer inicio', '<input id="u-must" type="checkbox" checked>') +
      UI.inputRow('Áreas (según el rol)', '<select id="u-areas" multiple size="4"></select>') +
      '</div><button type="submit">Crear (exigirá cambio de clave)</button></form></div>' +
      '<div class="card"><div id="tbl"></div></div>';
    function paintAreas() {
      var allowed = byRole[document.getElementById('u-role').value] || [];
      document.getElementById('u-areas').innerHTML = areas.areas
        .filter(function (a) { return allowed.indexOf(a.code) >= 0; })
        .map(function (a) { return '<option value="' + UI.esc(a.code) + '" selected>' + UI.esc(a.name) + '</option>'; })
        .join('');
    }
    document.getElementById('u-role').addEventListener('change', paintAreas);
    paintAreas();
    document.getElementById('f-u').addEventListener('submit', async function (e) {
      e.preventDefault();
      var sel = Array.prototype.map.call(document.getElementById('u-areas').selectedOptions, function (o) { return o.value; });
      try {
        await API.post('/users', {
          username: document.getElementById('u-name').value.trim(),
          fullName: document.getElementById('u-full').value.trim(),
          roleCode: document.getElementById('u-role').value,
          password: document.getElementById('u-pass').value,
          areaCodes: sel,
          mustChangePassword: document.getElementById('u-must').checked,
        });
        await render();
      } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
    });
    var data = await API.get('/users?page=1&pageSize=20');
    document.getElementById('tbl').innerHTML = '<table><tr><th>Usuario</th><th>Rol</th><th>Áreas</th><th>Activo</th><th></th></tr>' +
      data.items.map(function (u) {
        var names = u.areaCodes.map(function (c) { return areaNames[c] || c; }).join(', ');
        return '<tr><td>' + UI.esc(u.username) + '</td><td>' + UI.esc(u.roleCode) + '</td><td>' +
          UI.esc(names) + '</td><td>' + (u.isActive ? 'Sí' : 'No') + '</td><td>' +
          (u.isActive ? '<a href="#" data-off="' + u.id + '">Desactivar</a>' : '') + '</td></tr>';
      }).join('') + '</table>';
    view.querySelectorAll('a[data-off]').forEach(function (a) {
      a.addEventListener('click', async function (e) {
        e.preventDefault();
        try {
          await API.patch('/users/' + a.getAttribute('data-off'), { isActive: false });
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    });
  }

  async function viewAudit(view) {
    var data = await API.get('/audit?page=1&pageSize=20');
    view.innerHTML = '<div class="card"><h1>Auditoría</h1><table>' +
      '<tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Entidad</th></tr>' +
      data.items.map(function (a) {
        return '<tr><td>' + UI.fmtDateTime(a.createdAt) + '</td><td>' + UI.esc(a.username || '—') +
          '</td><td>' + UI.esc(a.action) + '</td><td>' + UI.esc((a.entityType || '') + ' ' + (a.entityId || '')) + '</td></tr>';
      }).join('') + '</table></div>';
  }

  document.addEventListener('DOMContentLoaded', main);
})();
