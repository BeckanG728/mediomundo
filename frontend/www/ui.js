/* Componentes de presentación reutilizables. Sin dependencias. */
(function () {
  'use strict';

  function esc(value) {
    return window.MunicipalAuth.escapeHtml(value);
  }

  function alertBox(kind, message) {
    return '<div class="alert ' + kind + '">' + esc(message) + '</div>';
  }

  function toast(kind, message) {
    var host = document.getElementById('municipal-toasts');
    if (!host) {
      host = document.createElement('div');
      host.id = 'municipal-toasts';
      host.className = 'toast-host';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    var el = document.createElement('div');
    el.className = 'toast toast--' + (kind || 'info');
    var text = document.createElement('span');
    text.textContent = String(message == null ? '' : message);
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Cerrar notificación');
    close.textContent = '\u00d7';
    close.addEventListener('click', function () { if (el.parentNode) el.parentNode.removeChild(el); });
    el.appendChild(text);
    el.appendChild(close);
    host.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, kind === 'error' ? 6000 : 4000);
  }

  function showMessage(boxId, kind, message) {
    var box = document.getElementById(boxId);
    if (box) box.innerHTML = '';
    toast(kind, message);
  }

  function errorMessage(err) {
    if (!err) return 'Error inesperado';
    if (err.code === 'PASSWORD_CHANGE_REQUIRED') return 'Debe cambiar su contraseña antes de continuar.';
    if (err.code === 'ACCOUNT_LOCKED') return 'Cuenta bloqueada temporalmente por intentos fallidos.';
    if (err.code === 'ACCOUNT_DISABLED') return 'La cuenta está desactivada.';
    return err.message || 'Error inesperado';
  }

  function statusBadge(status) {
    var cls = 'badge';
    if (['ATENDIDO', 'RESUELTA', 'EJECUTADA', 'FINALIZADA', 'PAGADO', 'ACEPTADA'].indexOf(status) >= 0) cls += ' ok';
    else if (['RECHAZADO', 'RECHAZADA', 'DESESTIMADA', 'ANULADO', 'ANULADA', 'NO_ATENDIDO', 'OBSERVADA', 'OBSERVADO'].indexOf(status) >= 0) cls += ' bad';
    else if (['DERIVADO', 'DERIVADA', 'PENDIENTE', 'EN_TRAMITE', 'EN_ATENCION', 'EN_CURSO', 'EN_EJECUCION', 'ENVIADA'].indexOf(status) >= 0) cls += ' warn';
    return '<span class="' + cls + '">' + esc(status) + '</span>';
  }

  function pager(id, page, pageSize, total, onPage) {
    var pages = Math.max(1, Math.ceil(total / pageSize));
    var box = document.getElementById(id);
    if (!box) return;
    box.innerHTML =
      '<button class="secondary" id="' + id + '-prev" ' + (page <= 1 ? 'disabled' : '') + '>Anterior</button>' +
      '<span>Página ' + page + ' de ' + pages + ' (' + total + ' registros)</span>' +
      '<button class="secondary" id="' + id + '-next" ' + (page >= pages ? 'disabled' : '') + '>Siguiente</button>';
    var prev = document.getElementById(id + '-prev');
    var next = document.getElementById(id + '-next');
    if (prev) prev.addEventListener('click', function () { onPage(page - 1); });
    if (next) next.addEventListener('click', function () { onPage(page + 1); });
  }

  function inputRow(label, inner) {
    return '<div><label>' + esc(label) + '</label>' + inner + '</div>';
  }

  function fmtDateTime(value) {
    if (!value) return '—';
    var d = new Date(value);
    return d.toLocaleString('es-PE', { hour12: false });
  }

  function fmtDate(value) {
    if (!value) return '—';
    var s = String(value).slice(0, 10).split('-');
    return s.length === 3 ? s[2] + '/' + s[1] + '/' + s[0] : String(value);
  }

  window.MunicipalUI = {
    esc: esc, alertBox: alertBox, showMessage: showMessage, toast: toast, errorMessage: errorMessage,
    statusBadge: statusBadge, pager: pager, inputRow: inputRow,
    fmtDateTime: fmtDateTime, fmtDate: fmtDate,
  };
})();
