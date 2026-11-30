/* Ficha compartida del expediente para los frontends de área: datos,
   historial, anexos con visor y acciones según el permiso real del usuario.
   El backend revalida todo; aquí solo se adapta la interfaz. */
(function () {
  'use strict';

  var UI = null;
  var API = null;

  function init() {
    UI = window.MunicipalUI;
    API = window.MunicipalAPI;
  }

  var NEXT = {
    PENDIENTE: ['EN_TRAMITE', 'ANULADO'],
    EN_TRAMITE: ['OBSERVADO', 'ATENDIDO', 'NO_ATENDIDO', 'ANULADO'],
    OBSERVADO: ['EN_TRAMITE', 'ANULADO'],
    RECHAZADO: ['ANULADO'],
    ATENDIDO: ['ARCHIVADO'],
    NO_ATENDIDO: ['ARCHIVADO'],
  };

  function can(user, perm) {
    return user && user.permissions.indexOf(perm) >= 0;
  }

  function isMember(user, areaCode) {
    return user && user.areas && user.areas.some(function (a) { return a.code === areaCode; });
  }

  // mode 'full': ficha + acciones; mode 'readonly': ficha + historial (Alcaldía).
  async function render(view, numero, user, mode) {
    init();
    var data = await API.get('/records/' + encodeURIComponent(numero));
    var r = data.record;
    var history = await API.get('/records/' + encodeURIComponent(numero) + '/history');
    var documents = [];
    var docsForbidden = false;
    try {
      documents = (await API.get('/records/' + encodeURIComponent(numero) + '/documents')).documents;
    } catch (err) {
      docsForbidden = err.status === 403;
      if (!docsForbidden) throw err;
    }
    var procPay = '';
    try {
      var proc = (await API.get('/procedures/' + encodeURIComponent(r.procedure.code))).procedure;
      procPay = '<tr><th>Costo del trámite</th><td>' + (proc.requierePago
        ? 'Con pago' + (proc.monto ? ': S/ ' + UI.esc(proc.monto) + ' ' + UI.esc(proc.moneda || 'PEN') : '') +
          ' <span class="muted">(provisional; verifica Tesorería)</span>'
        : 'Sin pago') + '</td></tr>';
    } catch (err2) { /* sin catálogo visible: se omite la fila */ }
    var html = '<div class="card"><h1>' + UI.esc(r.number) + ' ' + UI.statusBadge(r.status) + '</h1>' +
      '<div id="rd-msg"></div><table>' +
      '<tr><th>Trámite</th><td>' + UI.esc(r.procedure.code + ' — ' + r.procedure.name) + '</td></tr>' + procPay +
      '<tr><th>Solicitante</th><td>' + UI.esc(r.applicant.fullName) + ' (' + UI.esc(r.applicant.docType) + ' ' + UI.esc(r.applicant.docNumber) + ')</td></tr>' +
      '<tr><th>Contacto</th><td>' + UI.esc(r.applicant.phone || '—') + ' · ' + UI.esc(r.applicant.email || '—') + '</td></tr>' +
      '<tr><th>Asunto</th><td>' + UI.esc(r.subject) + '</td></tr>' +
      '<tr><th>Descripción</th><td>' + UI.esc(r.description) + '</td></tr>' +
      '<tr><th>Área</th><td>' + UI.esc(r.area.name) + ' (' + UI.esc(r.area.code) + ')</td></tr>' +
      '<tr><th>Recepción</th><td>' + UI.fmtDateTime(r.receivedAt) + ' · ' + UI.esc(r.receivedBy || '') + '</td></tr>' +
      (r.observations ? '<tr><th>Observaciones</th><td>' + UI.esc(r.observations) + '</td></tr>' : '') +
      (r.result ? '<tr><th>Resultado</th><td>' + UI.esc(r.result) + '</td></tr>' : '') +
      '</table>';
    if (mode === 'full') {
      html += '<div class="toolbar">' +
        (r.status === 'DERIVADO' && can(user, 'records.attend') && isMember(user, r.area.code)
          ? '<button id="rd-receive">Confirmar recepción</button><button class="danger" id="rd-reject">Rechazar derivación</button>' : '') +
        (can(user, 'receipts.print') ? '<button class="secondary" id="rd-receipt">Comprobante</button>' : '') +
        '</div>';
    }
    html += '</div>';

    if (mode === 'full') {
      html += '<div class="card"><h2>Cambiar estado</h2><form id="rd-status"><div class="row">' +
        UI.inputRow('Nuevo estado', '<select id="rd-to">' + (NEXT[r.status] || []).map(function (s) {
          return '<option>' + s + '</option>';
        }).join('') + '</select>') +
        UI.inputRow('Resultado (si atiende)', '<input id="rd-result">') +
        UI.inputRow('Motivo / observaciones', '<input id="rd-obs">') +
        UI.inputRow('Respuesta (al reanudar desde OBSERVADO)', '<input id="rd-response">') +
        '</div><button type="submit">Aplicar</button></form></div>';

      if (can(user, 'records.derive')) {
        html += '<div class="card"><h2>Derivar a otra área</h2><form id="rd-derive"><div class="row">' +
          UI.inputRow('Área destino', '<input id="rd-area" required>') +
          UI.inputRow('Motivo *', '<input id="rd-reason" required>') +
          '</div><button type="submit">Derivar</button></form></div>';
      }
      if (can(user, 'documents.upload')) {
        html += '<div class="card"><h2>Adjuntar documento</h2><form id="rd-doc"><div class="row">' +
          UI.inputRow('Tipo *', '<select id="rd-doctype"><option>ANEXO</option><option>PRINCIPAL</option><option>SUBSANACION</option><option>VOUCHER_PAGO</option></select>') +
          UI.inputRow('Archivo (pdf, jpg, png, docx, xlsx, txt)', '<input id="rd-file" type="file" required>') +
          '</div><button type="submit">Adjuntar</button></form></div>';
      }
    }

    html += '<div class="card"><h2>Anexos</h2>' +
      (docsForbidden
        ? '<p class="muted">Sin permiso para ver documentos.</p>'
        : '<table><tr><th>Archivo</th><th>Tipo</th><th>Tamaño</th><th></th></tr>' + documents.map(function (d) {
          return '<tr><td>' + UI.esc(d.originalName) + '</td><td>' + UI.esc(d.docType || 'ANEXO') + '</td><td>' + d.sizeBytes + ' bytes</td><td>' +
            '<a href="#" data-doc="' + d.id + '" class="rd-vw">Ver</a></td></tr>';
        }).join('') + '</table>') + '</div>';

    html += '<div class="card"><h2>Historial</h2><table><tr><th>De</th><th>A</th><th>Por</th><th>Fecha</th><th>Nota</th></tr>' +
      history.history.map(function (h) {
        return '<tr><td>' + UI.esc(h.fromStatus || '—') + '</td><td>' + UI.esc(h.toStatus) + '</td><td>' +
          UI.esc(h.changedBy || '') + '</td><td>' + UI.fmtDateTime(h.createdAt) + '</td><td>' + UI.esc(h.notes || '') + '</td></tr>';
      }).join('') + '</table></div>';

    view.innerHTML = html;

    view.querySelectorAll('a.rd-vw').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        window.open(API.url('/records/' + encodeURIComponent(numero) + '/documents/' + a.getAttribute('data-doc') + '/view'), '_blank');
      });
    });
    if (mode !== 'full') return;

    function refresh() { render(view, numero, user, mode).catch(function (err) { UI.showMessage('rd-msg', 'error', UI.errorMessage(err)); }); }

    var btnReceive = document.getElementById('rd-receive');
    if (btnReceive) {
      btnReceive.addEventListener('click', async function () {
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/reception', {});
          await refresh();
        } catch (err) { UI.showMessage('rd-msg', 'error', UI.errorMessage(err)); }
      });
    }
    var btnReject = document.getElementById('rd-reject');
    if (btnReject) {
      btnReject.addEventListener('click', async function () {
        var reason = window.prompt('Motivo del rechazo (competencia, duplicada, mal asignada):');
        if (!reason || !reason.trim()) return;
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/rejection', { reason: reason.trim() });
          await refresh();
        } catch (err) { UI.showMessage('rd-msg', 'error', UI.errorMessage(err)); }
      });
    }
    var btnReceipt = document.getElementById('rd-receipt');
    if (btnReceipt) {
      btnReceipt.addEventListener('click', function () {
        window.open(API.url('/records/' + encodeURIComponent(numero) + '/receipt'), '_blank');
      });
    }
    var fStatus = document.getElementById('rd-status');
    if (fStatus) {
      fStatus.addEventListener('submit', async function (e) {
        e.preventDefault();
        var to = document.getElementById('rd-to').value;
        var response = document.getElementById('rd-response').value.trim();
        // Al reanudar un expediente observado, el backend exige la respuesta (subsanación).
        if (r.status === 'OBSERVADO' && to === 'EN_TRAMITE' && !response) {
          UI.showMessage('rd-msg', 'error', 'Escriba la respuesta a la observación para reanudar el expediente.');
          return;
        }
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/status', {
            to: to,
            result: document.getElementById('rd-result').value.trim() || null,
            observations: document.getElementById('rd-obs').value.trim() || null,
            response: response || null,
          });
          await refresh();
        } catch (err) { UI.showMessage('rd-msg', 'error', UI.errorMessage(err)); }
      });
    }
    var fDerive = document.getElementById('rd-derive');
    if (fDerive) {
      fDerive.addEventListener('submit', async function (e) {
        e.preventDefault();
        try {
          await API.post('/records/' + encodeURIComponent(numero) + '/derivations', {
            toAreaCode: document.getElementById('rd-area').value.trim().toUpperCase(),
            reason: document.getElementById('rd-reason').value.trim(),
          });
          await refresh();
        } catch (err) { UI.showMessage('rd-msg', 'error', UI.errorMessage(err)); }
      });
    }
    var fDoc = document.getElementById('rd-doc');
    if (fDoc) {
      fDoc.addEventListener('submit', async function (e) {
        e.preventDefault();
        var file = document.getElementById('rd-file').files[0];
        if (!file) return;
        var form = new FormData();
        form.append('file', file);
        form.append('docType', document.getElementById('rd-doctype').value);
        try {
          await API.upload('/records/' + encodeURIComponent(numero) + '/documents', form);
          await refresh();
        } catch (err) { UI.showMessage('rd-msg', 'error', UI.errorMessage(err)); }
      });
    }
  }

  window.MunicipalRecordDetail = { render: render };
})();
