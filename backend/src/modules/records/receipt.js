'use strict';

const { escapeHtml } = require('../../utils/files');
const { findByNumber, canRead, serializeRecord } = require('./service');
const { getPool } = require('../../database/pool');
const { forbidden, notFound } = require('../../utils/errors');

function formatDateTime(value) {
  const date = new Date(value);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

function formatDate(value) {
  if (!value) return '—';
  const raw = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const [y, m, d] = raw.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Constancia imprimible A4 del registro. Acredita la recepción, no la
 * aprobación ni la resolución favorable de la solicitud. No es un comprobante
 * de pago: si el trámite exige pago, el comprobante es un archivo adjunto
 * aparte (evidencia declarada, no verificada).
 */
async function render({ number, auth }) {
  const row = await findByNumber(number);
  if (!row || !canRead(auth, row)) throw notFound('Expediente no encontrado');
  if (!auth.permissions.includes('receipts.print')) {
    throw forbidden('No tiene permisos para emitir comprobantes');
  }
  const record = await serializeRecord(row, { auth });
  const annexes = await getPool().query(
    'SELECT original_name, doc_type, size_bytes FROM documents WHERE record_id = ? ORDER BY id',
    [row.id],
  );
  const [proc] = await getPool().query(
    'SELECT requiere_pago FROM procedure_catalog WHERE id = ?',
    [row.procedure_id],
  );
  const vouchers = annexes.filter((a) => a.doc_type === 'VOUCHER_PAGO').length;
  const paymentCell = !proc || Number(proc.requiere_pago) !== 1
    ? 'No requerido por el trámite.'
    : vouchers > 0
      ? `Exigido por el trámite y adjuntado (${vouchers}). Evidencia declarada: no verifica que el pago sea válido.`
      : 'Exigido por el trámite y pendiente de adjuntar.';
  const annexRows = annexes.length
    ? annexes
        .map(
          (a, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(a.original_name)}</td><td>${escapeHtml(a.doc_type || 'ANEXO')}</td><td>${Number(a.size_bytes).toLocaleString('es-PE')} bytes</td></tr>`,
        )
        .join('')
    : '<tr><td colspan="4">Sin anexos registrados al momento de la emisión.</td></tr>';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>${escapeHtml(record.number)}</title>
<style>
@page { size: A4; margin: 20mm; }
body { font-family: Arial, Helvetica, sans-serif; color: #111; }
.header { text-align: center; border-bottom: 2px solid #111; padding-bottom: 8px; }
.header p { margin: 2px 0; }
h1 { font-size: 18px; margin: 16px 0 4px; text-align: center; }
.notice { text-align: center; font-size: 12px; margin-bottom: 16px; }
table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; font-size: 13px; }
th, td { border: 1px solid #555; padding: 6px 8px; text-align: left; vertical-align: top; }
th { width: 32%; background: #f0f0f0; }
.sign { display: flex; justify-content: space-between; margin-top: 48px; font-size: 13px; }
.sign div { width: 45%; border-top: 1px solid #111; padding-top: 4px; text-align: center; }
@media print { button, .btn, .print-hint { display: none; } }
</style>
</head>
<body>
<div class="header">
<p><strong>MUNICIPALIDAD DEL CENTRO POBLADO DE MEDIO MUNDO</strong></p>
<p>Distrito de Végueta — Provincia de Huaura — Perú</p>
<p>Mesa de Partes — Sistema de gestión administrativa (documento de demostración académica)</p>
</div>
<h1>CONSTANCIA DE RECEPCIÓN — ${escapeHtml(record.number)}</h1>
<p class="notice"><strong>Esta constancia acredita la recepción o registro de la solicitud. No acredita su aprobación, una resolución favorable ni la verificación de ningún pago.</strong></p>
<table>
<tr><th>Número de expediente</th><td>${escapeHtml(record.number)}</td></tr>
<tr><th>Trámite</th><td>${escapeHtml(record.procedure.code)} — ${escapeHtml(record.procedure.name)}</td></tr>
<tr><th>Fecha y hora de recepción</th><td>${escapeHtml(formatDateTime(record.receivedAt))}</td></tr>
<tr><th>Solicitante</th><td>${escapeHtml(record.applicant.fullName)} (${escapeHtml(record.applicant.docType)} ${escapeHtml(record.applicant.docNumber)})</td></tr>
<tr><th>Asunto</th><td>${escapeHtml(record.subject)}</td></tr>
<tr><th>Documento presentado</th><td>${escapeHtml(record.presentedDocument.type || '—')} ${escapeHtml(record.presentedDocument.number || '')} ${escapeHtml(record.presentedDocument.date ? formatDate(record.presentedDocument.date) : '')}</td></tr>
<tr><th>Folios</th><td>${escapeHtml(record.folioCount ?? '—')}</td></tr>
<tr><th>Área receptora</th><td>${escapeHtml(record.area.name)} (${escapeHtml(record.area.code)})</td></tr>
<tr><th>Usuario receptor</th><td>${escapeHtml(record.receivedBy || '—')}</td></tr>
<tr><th>Comprobante de pago</th><td>${escapeHtml(paymentCell)}</td></tr>
<tr><th>Observaciones</th><td>${escapeHtml(record.observations || '—')}</td></tr>
</table>
<h2 style="font-size:14px">Relación de anexos</h2>
<table>
<tr><th style="width:8%">N.º</th><th>Archivo</th><th>Tipo</th><th>Tamaño</th></tr>
${annexRows}
</table>
<div class="sign"><div>Usuario receptor</div><div>Sello de Mesa de Partes</div></div>
<p class="print-hint" style="text-align:center">Para archivar en PDF use la opción Imprimir de su navegador (Ctrl+P).</p>
</body>
</html>`;
}

module.exports = { render };
