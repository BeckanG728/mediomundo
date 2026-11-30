/* Tesorería: panel, expedientes del área, validación de pagos de trámites
   (con voucher y registro automático del ingreso) e historial de ingresos. */
(function () {
  'use strict';

  var UI = window.MunicipalUI;
  var API = window.MunicipalAPI;
  var user = null;
  var queueState = { page: 1 };
  var incomeState = { page: 1 };

  var LINKS = [
    { href: '#/', label: 'Panel' },
    { href: '#/expedientes', label: 'Expedientes del área' },
    { href: '#/pagos', label: 'Validar pagos', perms: ['payments.validate'] },
    { href: '#/ingresos', label: 'Ingresos', perms: ['payments.validate'] },
  ];

  function can(perm) {
    return user && user.permissions.indexOf(perm) >= 0;
  }

  function parseNumero(hash, prefix) {
    if (hash.indexOf(prefix) !== 0) return null;
    var parts = hash.split('=');
    return parts.length > 1 ? decodeURIComponent(parts[1]) : null;
  }

  async function main() {
    // Sin login propio: sesión del portal principal + acceso al área.
    var gate;
    try {
      gate = await window.MunicipalAuth.guardArea('TESORERIA', ['payments.validate']);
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
      var numeroExp = parseNumero(route, '#/expediente?numero=');
      var numeroPago = parseNumero(route, '#/pago?numero=');
      if (numeroExp) {
        await window.MunicipalRecordDetail.render(view, numeroExp, user, 'full');
      } else if (numeroPago) await viewPayDetail(view, numeroPago);
      else if (route === '#/expedientes') await viewRecords(view);
      else if (route === '#/pagos') await viewQueue(view);
      else if (route === '#/ingresos') await viewIncome(view);
      else await viewPanel(view);
    } catch (err) {
      if (err.status === 401) { window.location.href = window.MunicipalAuth.principalLoginUrl() + '?next=' + encodeURIComponent(window.location.href); return; }
      view.innerHTML = UI.alertBox('error', UI.errorMessage(err));
    }
  }

  async function viewRecords(view) {
    var data = await API.get('/records?areaCode=TESORERIA&page=1&pageSize=20');
    view.innerHTML = '<div class="card"><h1>Expedientes del área</h1><table>' +
      '<tr><th>Número</th><th>Asunto</th><th>Estado</th></tr>' +
      data.items.map(function (r) {
        return '<tr><td><a href="#/expediente?numero=' + encodeURIComponent(r.number) + '">' + UI.esc(r.number) + '</a></td><td>' +
          UI.esc(r.subject) + '</td><td>' + UI.statusBadge(r.status) + '</td></tr>';
      }).join('') + '</table></div>';
  }

  async function viewPanel(view) {
    var rep = await API.get('/reports/records-summary?areaCode=TESORERIA');
    var pending = null;
    try {
      var q = await API.get('/records/payment-queue?page=1&pageSize=100');
      pending = q.items.filter(function (i) { return i.paymentStatus !== 'CONFIRMADO'; }).length;
    } catch (e) { /* sin cola visible: se muestran solo expedientes */ }
    view.innerHTML = '<div class="card"><h1>Tesorería</h1>' +
      '<p class="muted">Validación de pagos de trámites e ingresos automáticos.</p></div>' +
      '<div class="grid-3">' +
      '<div class="stat-card-mini stat-card-mini--blue"><div class="value">' + rep.total + '</div><div class="label">Expedientes totales</div></div>' +
      '<div class="stat-card-mini stat-card-mini--orange"><div class="value">' + rep.pending + '</div><div class="label">Expedientes pendientes</div></div>' +
      (pending === null ? '' :
        '<div class="stat-card-mini stat-card-mini--green"><div class="value">' + pending + '</div><div class="label">Pagos por validar</div></div>') +
      '</div>';
  }

  async function viewQueue(view) {
    if (!can('payments.validate')) { view.innerHTML = UI.alertBox('error', 'Sin permiso de validación.'); return; }
    var data = await API.get('/records/payment-queue?page=' + queueState.page + '&pageSize=15');
    view.innerHTML = '<div class="card"><h1>Pagos por validar</h1>' +
      '<p class="muted">Trámites con pago requerido. Total: ' + data.total + '.</p><div id="msg"></div><table>' +
      '<tr><th>Número</th><th>Solicitante</th><th>Trámite</th><th>Monto (S/)</th><th>Pago</th><th>Voucher</th></tr>' +
      data.items.map(function (i) {
        return '<tr><td><a href="#/pago?numero=' + encodeURIComponent(i.number) + '">' + UI.esc(i.number) + '</a></td><td>' +
          UI.esc(i.applicant.fullName) + ' (' + UI.esc(i.applicant.docType) + ' ' + UI.esc(i.applicant.docNumber) + ')</td><td>' +
          UI.esc(i.procedure.code) + '</td><td>' + UI.esc(i.procedure.monto || '—') + '</td><td>' + UI.statusBadge(i.paymentStatus) + '</td><td>' +
          (i.voucherCount > 0 ? i.voucherCount + ' adjunto(s)' : '<span class="muted">Sin voucher</span>') + '</td></tr>';
      }).join('') + '</table><div class="pager" id="pager"></div></div>';
    UI.pager('pager', data.page, data.pageSize, data.total, function (p) { queueState.page = p; render(); });
  }

  async function viewPayDetail(view, numero) {
    if (!numero) { view.innerHTML = UI.alertBox('error', 'Falta el número de expediente.'); return; }
    var data = await API.get('/records/' + encodeURIComponent(numero) + '/payment-validations');
    var info = data.record;
    var documents = [];
    try { documents = (await API.get('/records/' + encodeURIComponent(numero) + '/documents')).documents; } catch (e) { /* sin permiso */ }
    var vouchers = documents.filter(function (d) { return (d.docType || 'ANEXO') === 'VOUCHER_PAGO'; });
    var procMonto = '';
    try {
      var proc = (await API.get('/procedures/' + encodeURIComponent(info.procedure.code))).procedure;
      procMonto = proc.monto ? 'S/ ' + UI.esc(proc.monto) + ' ' + UI.esc(proc.moneda || 'PEN') : '—';
    } catch (e) { /* sin catálogo visible */ }
    view.innerHTML = '<div class="card"><h1>' + UI.esc(info.number) + ' ' + UI.statusBadge(info.status) + '</h1>' +
      '<div id="msg"></div><table>' +
      '<tr><th>Trámite</th><td>' + UI.esc(info.procedure.code + ' — ' + info.procedure.name) + '</td></tr>' +
      '<tr><th>Importe a registrar (automático)</th><td><strong>' + procMonto + '</strong></td></tr>' +
      '<tr><th>Solicitante</th><td>' + UI.esc((info.applicant ? info.applicant.fullName : '—') + ' (' +
        UI.esc(info.applicant ? info.applicant.docType : '') + ' ' + UI.esc(info.applicant ? info.applicant.docNumber : '') + ')') + '</td></tr>' +
      '<tr><th>Asunto</th><td>' + UI.esc(info.subject) + '</td></tr>' +
      '</table></div>' +
      '<div class="card"><h2>Voucher de pago</h2>' +
      (vouchers.length
        ? '<table><tr><th>Archivo</th><th>Tamaño</th><th></th></tr>' + vouchers.map(function (d) {
          return '<tr><td>' + UI.esc(d.originalName) + '</td><td>' + d.sizeBytes + ' bytes</td><td>' +
            '<a href="#" data-doc="' + d.id + '" class="vw">Ver</a></td></tr>';
        }).join('') + '</table>'
        : '<p class="muted">Sin voucher adjunto: no se puede aprobar hasta que Mesa lo adjunte.</p>') +
      '</div>' +
      '<div class="card"><h2>Validar pago</h2><form id="f-pay"><div class="row">' +
      UI.inputRow('Estado *', '<select id="p-status"><option>CONFIRMADO</option><option>OBSERVADO</option><option>RECHAZADO</option></select>') +
      UI.inputRow('Voucher *', '<select id="p-doc"><option value="">—</option>' + vouchers.map(function (d) {
        return '<option value="' + d.id + '">' + UI.esc(d.originalName) + '</option>';
      }).join('') + '</select>') +
      UI.inputRow('Referencia de operación', '<input id="p-ref" maxlength="100">') +
      UI.inputRow('Fecha de pago', '<input id="p-date" type="date">') +
      UI.inputRow('Motivo *', '<input id="p-notes" required maxlength="2000" placeholder="Aprobado u observado porque…">') +
      '</div><button type="submit">Registrar validación</button></form>' +
      '<p class="muted">Al confirmar, el importe se registra automáticamente como ingreso.</p></div>' +
      '<div class="card"><h2>Historial de validaciones</h2><table><tr><th>Estado</th><th>Motivo</th><th>Por</th><th>Fecha</th></tr>' +
      data.validations.map(function (v) {
        return '<tr><td>' + UI.statusBadge(v.status) + '</td><td>' + UI.esc(v.notes || '') + '</td><td>' +
          UI.esc(v.createdBy || '') + '</td><td>' + UI.fmtDateTime(v.createdAt) + '</td></tr>';
      }).join('') + '</table></div>';
    view.querySelectorAll('a.vw').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        window.open(API.url('/records/' + encodeURIComponent(numero) + '/documents/' + a.getAttribute('data-doc') + '/view'), '_blank');
      });
    });
    document.getElementById('f-pay').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await API.post('/records/' + encodeURIComponent(numero) + '/payment-validations', {
          status: document.getElementById('p-status').value,
          documentId: Number(document.getElementById('p-doc').value) || null,
          operationRef: document.getElementById('p-ref').value.trim() || null,
          paidAt: document.getElementById('p-date').value || null,
          notes: document.getElementById('p-notes').value.trim(),
        });
        await render();
      } catch (err) { UI.showMessage('msg', 'error', UI.errorMessage(err)); }
    });
  }

  async function viewIncome(view) {
    if (!can('payments.validate')) { view.innerHTML = UI.alertBox('error', 'Sin permiso de validación.'); return; }
    var data = await API.get('/treasury?page=' + incomeState.page + '&pageSize=20');
    view.innerHTML = '<div class="card"><h1>Ingresos por pagos confirmados</h1>' +
      '<p class="muted">Registro automático al confirmar Tesorería. Total S/ ' + Number(data.sums.ingresos).toFixed(2) + '.</p></div>' +
      '<div class="card"><table><tr><th>Código</th><th>Concepto</th><th>Monto (S/)</th><th>Fecha</th><th>Registrado por</th></tr>' +
      data.items.map(function (o) {
        return '<tr><td>' + UI.esc(o.code) + '</td><td>' + UI.esc(o.concept) + '</td><td>' +
          Number(o.amount).toFixed(2) + '</td><td>' + UI.fmtDate(o.operationDate) + '</td><td>' + UI.esc(o.registeredBy || '—') + '</td></tr>';
      }).join('') + '</table><div class="pager" id="pager"></div></div>';
    UI.pager('pager', data.page, data.pageSize, data.total, function (p) { incomeState.page = p; render(); });
  }

  document.addEventListener('DOMContentLoaded', main);
})();
