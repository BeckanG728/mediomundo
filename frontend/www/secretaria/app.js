/* Secretaría General: Mesa de Partes (panel, expedientes y registro). */
(function () {
  'use strict';

  var UI = window.MunicipalUI;
  var API = window.MunicipalAPI;
  var user = null;
  var state = { page: 1, filters: {} };

  var LINKS = [
    { href: '#/', label: 'Panel' },
    { href: '#/expedientes', label: 'Expedientes' },
    { href: '#/nuevo', label: 'Nuevo registro', perms: ['records.create'] },
    { href: '#/tramites', label: 'Trámites', perms: ['catalog.write'] },
  ];

  function can(perm) {
    return user && user.permissions.indexOf(perm) >= 0;
  }

  function parseHash() {
    var h = window.location.hash || '#/';
    var q = {};
    var qi = h.indexOf('?');
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (p) {
        var kv = p.split('=');
        q[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
      });
      h = h.slice(0, qi);
    }
    return { route: h, query: q };
  }

  async function main() {
    // Sin login propio: sesión del portal principal + acceso al área.
    var gate;
    try {
      // Mesa de Partes y Registro Civil (y Rentas, sin frontend propio) operan
      // expedientes desde este frontend; el backend aplica el aislamiento por área.
      gate = await window.MunicipalAuth.guardArea(
        ['MESA_DE_PARTES', 'REGISTRO_CIVIL', 'RENTAS'],
        ['records.create', 'records.read.all', 'records.read.area'],
      );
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
    var parsed = parseHash();
    var view = document.getElementById('view');
    try {
      if (parsed.route === '#/expedientes') await viewRecords(view);
      else if (parsed.route === '#/nuevo') await viewNew(view);
      else if (parsed.route === '#/tramites') await window.MunicipalCatalogAdmin.render(view, user, {
        areas: (user.areas || []).filter(function (a) {
          return a.code === 'REGISTRO_CIVIL' || a.code === 'RENTAS';
        }),
      });
      else if (parsed.route === '#/expediente') await viewDetail(view, parsed.query.numero);
      else await viewDashboard(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewDashboard(view) {
    var data = await API.get('/records?page=1&pageSize=5');
    var counts = {};
    data.items.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
    view.innerHTML =
      '<div class="card"><h1>Mesa de Partes</h1>' +
      '<p class="muted">Total visible: ' + data.total + '. Últimos registros:</p></div>' +
      '<div class="card"><table><tr><th>Número</th><th>Asunto</th><th>Estado</th></tr>' +
      data.items.map(function (r) {
        return '<tr><td><a href="#/expediente?numero=' + encodeURIComponent(r.number) + '">' + UI.esc(r.number) +
          '</a></td><td>' + UI.esc(r.subject) + '</td><td>' + UI.statusBadge(r.status) + '</td></tr>';
      }).join('') + '</table></div>';
  }

  function filterForm() {
    return '<div class="card"><form id="f-filters"><div class="row">' +
      UI.inputRow('Número', '<input id="f-number" value="' + UI.esc(state.filters.number || '') + '">') +
      UI.inputRow('Solicitante', '<input id="f-applicant" value="' + UI.esc(state.filters.applicant || '') + '">') +
      UI.inputRow('Estado', '<select id="f-status"><option value="">Todos</option>' +
        ['PENDIENTE', 'DERIVADO', 'EN_TRAMITE', 'OBSERVADO', 'RECHAZADO', 'ATENDIDO', 'NO_ATENDIDO', 'ARCHIVADO', 'ANULADO']
          .map(function (s) { return '<option' + (state.filters.status === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') +
        '</select>') +
      '</div><button type="submit">Buscar</button></form></div>';
  }

  async function viewRecords(view) {
    view.innerHTML = '<div class="card"><h1>Expedientes</h1></div>' + filterForm() +
      '<div class="card"><div id="msg"></div><div id="tbl"></div><div class="pager" id="pager"></div></div>';
    document.getElementById('f-filters').addEventListener('submit', function (e) {
      e.preventDefault();
      state.filters = {
        number: document.getElementById('f-number').value.trim(),
        applicant: document.getElementById('f-applicant').value.trim(),
        status: document.getElementById('f-status').value,
      };
      state.page = 1;
      loadRecords();
    });
    async function loadRecords() {
      var q = '?page=' + state.page + '&pageSize=15';
      ['number', 'applicant', 'status'].forEach(function (k) {
        if (state.filters[k]) q += '&' + k + '=' + encodeURIComponent(state.filters[k]);
      });
      var data = await API.get('/records' + q);
      document.getElementById('tbl').innerHTML = data.items.length
        ? '<table><tr><th>Número</th><th>Solicitante</th><th>Trámite</th><th>Estado</th></tr>' +
          data.items.map(function (r) {
            return '<tr><td><a href="#/expediente?numero=' + encodeURIComponent(r.number) + '">' + UI.esc(r.number) +
              '</a></td><td>' + UI.esc(r.applicant.fullName) + '</td><td>' + UI.esc(r.procedure.code) +
              '</td><td>' + UI.statusBadge(r.status) + '</td></tr>';
          }).join('') + '</table>'
        : '<p class="muted">Sin resultados.</p>';
      UI.pager('pager', data.page, data.pageSize, data.total, function (p) { state.page = p; loadRecords(); });
    }
    await loadRecords();
  }

  async function viewNew(view) {
    if (!can('records.create')) { view.innerHTML = UI.alertBox('error', 'Sin permiso de registro.'); return; }
    var catalog = await API.get('/procedures?isActive=true&page=1&pageSize=100');
    function payLabel(p) {
      return p.requierePago ? ' · Con pago' + (p.monto ? ' (S/ ' + p.monto + ')' : '') : '';
    }
    view.innerHTML = '<div class="card"><h1>Registro de solicitud</h1><div id="msg"></div>' +
      '<form id="f-new"><div class="row">' +
      UI.inputRow('Trámite *', '<select id="n-proc" required>' + catalog.items.map(function (p) {
        return '<option value="' + UI.esc(p.code) + '">' + UI.esc(p.code + ' — ' + p.name) + payLabel(p) + '</option>';
      }).join('') + '</select>') +
      '</div><div class="card" id="n-proc-info"></div><div class="row">' +
      UI.inputRow('Tipo de persona *', '<select id="n-ptype"><option>NATURAL</option><option>JURIDICA</option></select>') +
      UI.inputRow('Tipo de documento *', '<select id="n-dtype"><option>DNI</option><option>RUC</option><option>CE</option><option>PASAPORTE</option><option>OTRO</option></select>') +
      UI.inputRow('Número de documento *', '<input id="n-doc" required maxlength="20">') +
      '</div><div class="row">' +
      UI.inputRow('Nombres y apellidos / razón social *', '<input id="n-name" required maxlength="200">') +
      UI.inputRow('Teléfono *', '<input id="n-phone" maxlength="30">') +
      UI.inputRow('Correo (opcional)', '<input id="n-email" type="email" maxlength="150">') +
      UI.inputRow('Dirección', '<input id="n-address" maxlength="300">') +
      '</div><div class="row">' +
      UI.inputRow('Asunto *', '<input id="n-subject" required maxlength="300">') +
      UI.inputRow('Folios', '<input id="n-folios" type="number" min="0" value="0">') +
      '</div><div class="row">' +
      UI.inputRow('Descripción *', '<textarea id="n-desc" required></textarea>') +
      UI.inputRow('Observaciones', '<textarea id="n-obs"></textarea>') +
      '</div><button type="submit">Registrar</button></form></div>';
    function paintProcInfo() {
      var code = document.getElementById('n-proc').value;
      var p = null;
      for (var i = 0; i < catalog.items.length; i++) {
        if (catalog.items[i].code === code) { p = catalog.items[i]; break; }
      }
      var box = document.getElementById('n-proc-info');
      if (!p) { box.innerHTML = ''; return; }
      var pay = p.requierePago
        ? '<strong>Con pago</strong>' + (p.monto ? ': S/ ' + UI.esc(p.monto) + ' ' + UI.esc(p.moneda || 'PEN') : '') +
          ' <span class="muted">(el voucher se adjunta en la ficha; Tesorería lo valida)</span>'
        : '<strong>Sin pago</strong>: no requiere validación de Tesorería.';
      box.innerHTML = '<h2>Detalle del trámite</h2>' +
        (p.requirements ? '<p>' + UI.esc(p.requirements) + '</p>' : '<p class="muted">Sin requisitos registrados.</p>') +
        '<p>' + pay + '</p>';
    }
    document.getElementById('n-proc').addEventListener('change', paintProcInfo);
    paintProcInfo();
    document.getElementById('f-new').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = e.target.querySelector('button');
      btn.disabled = true;
      try {
        var data = await API.post('/records', {
          procedureCode: document.getElementById('n-proc').value,
          applicant: {
            personType: document.getElementById('n-ptype').value,
            docType: document.getElementById('n-dtype').value,
            docNumber: document.getElementById('n-doc').value.trim(),
            fullName: document.getElementById('n-name').value.trim(),
            phone: document.getElementById('n-phone').value.trim() || null,
            email: document.getElementById('n-email').value.trim() || null,
            address: document.getElementById('n-address').value.trim() || null,
          },
          subject: document.getElementById('n-subject').value.trim(),
          description: document.getElementById('n-desc').value.trim(),
          folioCount: Number(document.getElementById('n-folios').value) || 0,
          observations: document.getElementById('n-obs').value.trim() || null,
        });
        window.location.hash = '#/expediente?numero=' + encodeURIComponent(data.record.number);
      } catch (err) {
        UI.showMessage('msg', 'error', UI.errorMessage(err));
      } finally {
        btn.disabled = false;
      }
    });
  }

  async function viewDetail(view, numero) {
    if (!numero) { view.innerHTML = UI.alertBox('error', 'Falta el número de expediente.'); return; }
    var data = await API.get('/records/' + encodeURIComponent(numero));
    var r = data.record;
    var history = await API.get('/records/' + encodeURIComponent(numero) + '/history');
    var derivations = [];
    var documents = [];
    try { derivations = (await API.get('/records/' + encodeURIComponent(numero) + '/derivations')).derivations; } catch (e) { /* sin permiso */ }
    try { documents = (await API.get('/records/' + encodeURIComponent(numero) + '/documents')).documents; } catch (e) { /* sin permiso */ }
    // Observación de pago de Tesorería (solo lectura): si el trámite exige pago,
    // se muestra la validación vigente para que Mesa de Partes conozca el motivo.
    var payValidations = [];
    try { payValidations = (await API.get('/records/' + encodeURIComponent(numero) + '/payment-validations')).validations || []; } catch (e) { /* trámite sin pago o sin permiso */ }
    var lastPay = payValidations.length ? payValidations[payValidations.length - 1] : null;
    var procPay = '';
    try {
      var proc = (await API.get('/procedures/' + encodeURIComponent(r.procedure.code))).procedure;
      procPay = '<tr><th>Costo del trámite</th><td>' + (proc.requierePago
        ? 'Con pago' + (proc.monto ? ': S/ ' + UI.esc(proc.monto) + ' ' + UI.esc(proc.moneda || 'PEN') : '') +
          ' <span class="muted">(provisional; verifica Tesorería)</span>'
        : 'Sin pago') + '</td></tr>';
    } catch (e) { /* sin catálogo visible: se omite la fila */ }
    var html = '<div class="card"><h1>' + UI.esc(r.number) + ' ' + UI.statusBadge(r.status) + '</h1>' +
      '<div id="msg"></div>' +
      '<table><tr><th>Trámite</th><td>' + UI.esc(r.procedure.code + ' — ' + r.procedure.name) + '</td></tr>' + procPay +
      '<tr><th>Solicitante</th><td>' + UI.esc(r.applicant.fullName) + ' (' + UI.esc(r.applicant.docType) + ' ' + UI.esc(r.applicant.docNumber) + ')</td></tr>' +
      '<tr><th>Contacto</th><td>' + UI.esc(r.applicant.phone || '—') + ' · ' + UI.esc(r.applicant.email || '—') + '</td></tr>' +
      '<tr><th>Asunto</th><td>' + UI.esc(r.subject) + '</td></tr>' +
      '<tr><th>Descripción</th><td>' + UI.esc(r.description) + '</td></tr>' +
      '<tr><th>Recepción</th><td>' + UI.fmtDateTime(r.receivedAt) + ' · ' + UI.esc(r.receivedBy || '') + '</td></tr>' +
      (r.observations ? '<tr><th>Observaciones</th><td>' + UI.esc(r.observations) + '</td></tr>' : '') +
      (lastPay ? '<tr><th>Validación de pago</th><td>' + UI.statusBadge(lastPay.status) + '</td></tr>' : '') +
      (lastPay && (lastPay.status === 'OBSERVADO' || lastPay.status === 'RECHAZADO')
        ? '<tr><th>Observación de Tesorería</th><td>' + UI.esc(lastPay.notes || '') +
          (lastPay.createdBy ? ' <span class="muted">— ' + UI.esc(lastPay.createdBy) + '</span>' : '') +
          (lastPay.createdAt ? ' <span class="muted">· ' + UI.fmtDateTime(lastPay.createdAt) + '</span>' : '') +
          '</td></tr>'
        : '') +
      (r.result ? '<tr><th>Resultado</th><td>' + UI.esc(r.result) + '</td></tr>' : '') +
      '</table><div class="toolbar">' +
      (can('receipts.print') ? '<a class="btn" href="#" id="btn-receipt">Comprobante</a>' : '') +
      '</div></div>';

    // Mesa (solo classify) no gestiona el trámite: solo anula registros recientes
    // o devuelve lo observado ya corregido. El formulario genérico es para quien atiende/cierra.
    if (can('records.attend') || can('records.close')) {
      html += '<div class="card"><h2>Cambiar estado</h2><form id="f-status"><div class="row">' +
        UI.inputRow('Nuevo estado', '<select id="s-to"></select>') +
        UI.inputRow('Resultado (si atiende)', '<input id="s-result">') +
        UI.inputRow('Motivo / observaciones', '<input id="s-obs">') +
        UI.inputRow('Respuesta (al reanudar desde OBSERVADO)', '<input id="s-response">') +
        UI.inputRow('Nota de historial', '<input id="s-notes">') +
        '</div><button type="submit">Aplicar</button></form></div>';
    } else {
      html += '<div class="card"><h2>Acciones de Mesa de Partes</h2><div class="toolbar">' +
        (r.status === 'PENDIENTE' ? '<button class="danger" id="btn-anular">Anular trámite</button>' : '') +
        (r.status === 'OBSERVADO'
          ? '<div style="display:flex;gap:8px;align-items:flex-end;margin-top:8px">' +
            '<div style="flex:1">' + UI.inputRow('Nota de devolución (p. ej. documento adjuntado)', '<input id="in-corregido-nota">') + '</div>' +
            '<div><button id="btn-corregido"' + (r.observations ? '' : ' disabled title="Sin observaciones registradas"') + '>Observación corregida</button></div>' +
            '</div>'
          : '') +
        '</div>' +
        (r.status === 'OBSERVADO' && !r.observations
          ? '<p class="muted">Sin observaciones registradas: no hay nada que devolver como corregido.</p>' : '') +
        '</div>';
    }

    html += '<div class="card"><h2>Derivar a otra área</h2><form id="f-derive"><div class="row">' +
      UI.inputRow('Área destino', '<input id="d-area" placeholder="DESARROLLO_URBANO_RURAL" required>') +
      UI.inputRow('Motivo *', '<input id="d-reason" required>') +
      '</div><button type="submit">Derivar</button></form>' +
      '<h2>Derivaciones</h2><table><tr><th>Origen</th><th>Destino</th><th>Envío</th><th>Motivo</th><th>Recepción</th></tr>' +
      derivations.map(function (d) {
        return '<tr><td>' + UI.esc(d.fromAreaCode) + '</td><td>' + UI.esc(d.toAreaCode) + '</td><td>' +
          UI.statusBadge(d.status || 'ENVIADA') + '</td><td>' +
          UI.esc(d.reason) + (d.status === 'RECHAZADA' && d.rejectReason ? ' — Rechazo: ' + UI.esc(d.rejectReason) : '') + '</td><td>' + (d.receivedAt ? UI.fmtDateTime(d.receivedAt) + ' · ' + UI.esc(d.receivedBy || '') : 'Pendiente') + '</td></tr>';
      }).join('') + '</table></div>';

    html += '<div class="card"><h2>Documentos</h2>' + (can('documents.upload')
      ? '<form id="f-doc"><div class="row">' +
        UI.inputRow('Tipo *', '<select id="doc-type"><option>ANEXO</option><option>PRINCIPAL</option><option>SUBSANACION</option><option>VOUCHER_PAGO</option></select>') +
        UI.inputRow('Archivo (pdf, jpg, png, docx, xlsx, txt)', '<input id="doc-file" type="file" required>') +
        '</div><button type="submit">Adjuntar</button></form>'
      : '<p class="muted">Solo Mesa de Partes digitaliza documentos.</p>') +
      '<table><tr><th>Archivo</th><th>Tipo</th><th>Tamaño</th><th></th></tr>' +
      documents.map(function (d) {
        return '<tr><td>' + UI.esc(d.originalName) + '</td><td>' + UI.esc(d.docType || 'ANEXO') + '</td><td>' + d.sizeBytes + ' bytes</td><td>' +
          '<a href="#" data-doc="' + d.id + '" class="vw">Ver</a></td></tr>';
      }).join('') + '</table></div>';

    html += '<div class="card"><h2>Historial</h2><table><tr><th>De</th><th>A</th><th>Por</th><th>Fecha</th><th>Nota</th></tr>' +
      history.history.map(function (h) {
        return '<tr><td>' + UI.esc(h.fromStatus || '—') + '</td><td>' + UI.esc(h.toStatus) + '</td><td>' +
          UI.esc(h.changedBy || '') + '</td><td>' + UI.fmtDateTime(h.createdAt) + '</td><td>' + UI.esc(h.notes || '') + '</td></tr>';
      }).join('') + '</table></div>';

    view.innerHTML = html;

    var TRANSITIONS = {
      PENDIENTE: ['EN_TRAMITE', 'ANULADO'],
      EN_TRAMITE: ['OBSERVADO', 'ATENDIDO', 'NO_ATENDIDO', 'ANULADO'],
      OBSERVADO: ['EN_TRAMITE', 'ANULADO'],
      RECHAZADO: ['ANULADO'],
      ATENDIDO: ['ARCHIVADO'],
      NO_ATENDIDO: ['ARCHIVADO'],
    };
    var fStatus = document.getElementById('f-status');
    if (fStatus) {
      document.getElementById('s-to').innerHTML = (TRANSITIONS[r.status] || [])
        .map(function (s) { return '<option>' + s + '</option>'; }).join('') || '<option value="">(terminal)</option>';
      fStatus.addEventListener('submit', async function (e) {
        e.preventDefault();
        var to = document.getElementById('s-to').value;
        var response = document.getElementById('s-response').value.trim();
        // Al reanudar un expediente observado, el backend exige la respuesta (subsanación).
        if (r.status === 'OBSERVADO' && to === 'EN_TRAMITE' && !response) {
          UI.showMessage('msg', 'error', 'Escriba la respuesta a la observación para reanudar el expediente.');
          return;
        }
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/status', {
            to: to,
            result: document.getElementById('s-result').value.trim() || null,
            observations: document.getElementById('s-obs').value.trim() || null,
            response: response || null,
            notes: document.getElementById('s-notes').value.trim() || null,
          });
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    }
    var btnAnular = document.getElementById('btn-anular');
    if (btnAnular) {
      btnAnular.addEventListener('click', async function () {
        var motive = window.prompt('Motivo de la anulación:');
        if (!motive || !motive.trim()) return;
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/status', {
            to: 'ANULADO',
            observations: motive.trim(),
            notes: 'Anulado por Mesa de Partes',
          });
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    }
    var btnCorregido = document.getElementById('btn-corregido');
    if (btnCorregido && !btnCorregido.disabled) {
      btnCorregido.addEventListener('click', async function () {
        var nota = document.getElementById('in-corregido-nota').value.trim();
        // El backend exige la respuesta a la observación para reanudar (subsanación formal).
        if (!nota) {
          UI.showMessage('msg', 'error', 'Escriba la respuesta a la observación (qué se corrigió o qué documento se adjuntó).');
          return;
        }
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/status', {
            to: 'EN_TRAMITE',
            response: nota,
            notes: nota,
          });
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    }
    document.getElementById('f-derive').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await API.post('/records/' + encodeURIComponent(numero) + '/derivations', {
          toAreaCode: document.getElementById('d-area').value.trim().toUpperCase(),
          reason: document.getElementById('d-reason').value.trim(),
        });
        await render();
      } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
    });
    var fDoc = document.getElementById('f-doc');
    if (fDoc) {
      fDoc.addEventListener('submit', async function (e) {
        e.preventDefault();
        var file = document.getElementById('doc-file').files[0];
        if (!file) return;
        var form = new FormData();
        form.append('file', file);
        form.append('docType', document.getElementById('doc-type').value);
        try {
          await API.upload('/records/' + encodeURIComponent(numero) + '/documents', form);
          await render();
        } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
      });
    }
    view.querySelectorAll('a.vw').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        // Visualización en pestaña con la cookie de sesión; el backend valida permisos.
        window.open(window.MunicipalAPI.url(
          '/records/' + encodeURIComponent(numero) + '/documents/' + a.getAttribute('data-doc') + '/view',
        ), '_blank');
      });
    });
    var receiptBtn = document.getElementById('btn-receipt');
    if (receiptBtn) {
      receiptBtn.addEventListener('click', function (e) {
        e.preventDefault();
        // El backend genera el comprobante A4; se abre con la sesión activa.
        window.open(window.MunicipalAPI.url('/records/' + encodeURIComponent(numero) + '/receipt'), '_blank');
      });
    }
  }

  document.addEventListener('DOMContentLoaded', main);
})();
