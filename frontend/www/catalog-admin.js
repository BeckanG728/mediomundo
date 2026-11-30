/* Administración del catálogo propio del área: crear y desactivar trámites.
   Cada área gestiona los suyos; el backend exige pertenencia al área destino
   y monto positivo cuando hay pago (sin pago el monto es 0). */
(function () {
  'use strict';

  var UI = null;
  var API = null;

  function init() {
    UI = window.MunicipalUI;
    API = window.MunicipalAPI;
  }

  function can(user, perm) {
    return user && user.permissions.indexOf(perm) >= 0;
  }

  // opts: { areas: [{ code, name }] } (destinos del área, ya filtrados).
  async function render(view, user, opts) {
    init();
    var areas = (opts && opts.areas) || [];
    var state = { areaCode: areas.length ? areas[0].code : '', page: 1 };
    if (!areas.length) {
      view.innerHTML = UI.alertBox('error', 'Su usuario no tiene áreas con trámites asignadas.');
      return;
    }
    var html = '<div class="card"><h1>Trámites del área</h1><div id="cat-msg"></div>';
    if (areas.length > 1) {
      html += '<div class="row">' + UI.inputRow('Área *', '<select id="cat-area">' + areas.map(function (a) {
        return '<option value="' + UI.esc(a.code) + '">' + UI.esc(a.name) + '</option>';
      }).join('') + '</select>') + '</div>';
    }
    if (can(user, 'catalog.write')) {
      html += '<form id="f-cat"><div class="row">' +
        UI.inputRow('Nombre *', '<input id="cat-name" required maxlength="200">') +
        UI.inputRow('Requisitos (informativos)', '<textarea id="cat-req"></textarea>') +
        UI.inputRow('Requiere pago', '<input id="cat-pay" type="checkbox">') +
        UI.inputRow('Monto (S/) * si requiere pago', '<input id="cat-amount" inputmode="decimal" placeholder="50.00">') +
        '</div><button type="submit">Crear (código automático)</button></form>';
    }
    html += '</div><div class="card"><div id="cat-tbl"></div><div class="pager" id="cat-pager"></div></div>';
    view.innerHTML = html;

    function currentArea() {
      var sel = document.getElementById('cat-area');
      return sel ? sel.value : state.areaCode;
    }

    async function load() {
      var areaCode = currentArea();
      var data = await API.get('/procedures?areaCode=' + encodeURIComponent(areaCode) + '&page=' + state.page + '&pageSize=20');
      document.getElementById('cat-tbl').innerHTML = data.items.length
        ? '<table><tr><th>Código</th><th>Nombre</th><th>Pago</th><th>Activo</th><th></th></tr>' +
          data.items.map(function (p) {
            return '<tr><td>' + UI.esc(p.code) + '</td><td>' + UI.esc(p.name) + '</td><td>' +
              (p.requierePago ? 'Sí (S/ ' + UI.esc(p.monto) + ')' : 'No') + '</td><td>' + (p.isActive ? 'Sí' : 'No') + '</td><td>' +
              (p.isActive && can(user, 'catalog.write') ? '<a href="#" data-deact="' + UI.esc(p.code) + '">Desactivar</a>' : '') + '</td></tr>';
          }).join('') + '</table>'
        : '<p class="muted">Sin trámites en esta área.</p>';
      UI.pager('cat-pager', data.page, data.pageSize, data.total, function (p) { state.page = p; load(); });
      view.querySelectorAll('a[data-deact]').forEach(function (a) {
        a.addEventListener('click', async function (e) {
          e.preventDefault();
          try {
            await API.patch('/procedures/' + encodeURIComponent(a.getAttribute('data-deact')), { isActive: false });
            await load();
          } catch (err) { UI.showMessage('cat-msg', 'error', UI.errorMessage(err)); }
        });
      });
    }

    var areaSel = document.getElementById('cat-area');
    if (areaSel) {
      areaSel.addEventListener('change', function () { state.page = 1; load(); });
    }
    var form = document.getElementById('f-cat');
    if (form) {
      var pay = document.getElementById('cat-pay');
      var amount = document.getElementById('cat-amount');
      pay.addEventListener('change', function () { amount.required = pay.checked; });
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        try {
          await API.post('/procedures', {
            name: document.getElementById('cat-name').value.trim(),
            areaCode: currentArea(),
            requirements: document.getElementById('cat-req').value.trim() || null,
            requierePago: pay.checked,
            monto: amount.value.trim() || null,
          });
          form.reset();
          state.page = 1;
          await load();
        } catch (err) { UI.showMessage('cat-msg', 'error', UI.errorMessage(err)); }
      });
    }
    await load();
  }

  window.MunicipalCatalogAdmin = { render: render };
})();
