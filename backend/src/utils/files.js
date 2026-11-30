'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { fileRejected } = require('./errors');

// Extensiones permitidas y su tipo real esperado (por firma binaria).
const ALLOWED = {
  pdf: { mime: 'application/pdf', magic: [Buffer.from('%PDF')] },
  jpg: { mime: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  jpeg: { mime: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  png: { mime: 'image/png', magic: [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])] },
  webp: { mime: 'image/webp', magic: [Buffer.from('RIFF'), Buffer.from('WEBP')] },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])],
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])],
  },
  txt: { mime: 'text/plain', magic: null }, // se valida como texto UTF-8 sin nulos
};

function extensionOf(filename) {
  const base = String(filename || '').split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  if (dot < 0) return '';
  return base.slice(dot + 1).toLowerCase();
}

function startsWith(buffer, prefix, offset = 0) {
  if (buffer.length < offset + prefix.length) return false;
  return prefix.equals(buffer.subarray(offset, offset + prefix.length));
}

function isText(buffer) {
  if (buffer.length === 0 || buffer.includes(0)) return false;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    // Rechaza la mayoría de binarios: exige proporción alta de imprimibles/espacios.
    let printable = 0;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) printable += 1;
    }
    return printable / [...text].length > 0.9;
  } catch {
    return false;
  }
}

/**
 * Valida extensión, tamaño y tipo real del archivo. Devuelve { extension, mime }.
 * Lanza FILE_REJECTED si no cumple.
 */
function validateUpload(file, maxBytes) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw fileRejected('Debe adjuntar un archivo no vacío');
  }
  if (file.buffer.length > maxBytes) {
    throw fileRejected(`El archivo supera el tamaño máximo de ${config.documents.maxMb} MB`);
  }
  const extension = extensionOf(file.originalname);
  const rule = ALLOWED[extension];
  if (!rule) {
    throw fileRejected(`Extensión no permitida: .${extension || '(sin extensión)'}`);
  }
  // RIFF(0-3) + tamaño(4-7) + WEBP(8-11): la segunda firma va con desplazamiento 8.
  const ok = rule.magic === null
    ? isText(file.buffer)
    : rule.magic.every((sig, i) => startsWith(file.buffer, sig, i === 1 ? 8 : 0));
  if (!ok) {
    throw fileRejected('El contenido del archivo no corresponde a su extensión');
  }
  return { extension, mime: rule.mime };
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function saveStoredFile(storedName, buffer, baseDir = config.documents.storageDir) {
  await fs.promises.mkdir(baseDir, { recursive: true });
  const full = path.join(baseDir, storedName);
  // stored_name es hexadecimal generado por el servidor: no hay recorrido de rutas.
  await fs.promises.writeFile(full, buffer, { flag: 'wx' });
  return full;
}

async function removeStoredFile(storedName, baseDir = config.documents.storageDir) {
  try {
    await fs.promises.unlink(path.join(baseDir, storedName));
  } catch {
    /* ya eliminado o nunca escrito; no oculta el error original */
  }
}

function storedPath(storedName, baseDir = config.documents.storageDir) {
  return path.join(baseDir, storedName);
}

/** Nombre original saneado para la carpeta compartida: sin rutas, sin
 * caracteres de control y con extensión conservada. Se antepone el código
 * (p. ej. INST-0006_archivo.pdf) para unicidad y localización directa. */
function sanitizeFilename(originalName, code) {
  const base = String(originalName || '').split(/[\\/]/).pop().trim();
  const clean = base.replace(/[\x00-\x1F\x7F<>:"|?*]/g, '').replace(/\s+/g, ' ').slice(-120) || 'archivo';
  return `${code}_${clean}`;
}

/** Directorio del área: todas las áreas, incluida ALCALDIA, al mismo nivel. */
function areaDir(baseDir, areaCode) {
  if (!/^[A-Z0-9_]{2,40}$/.test(areaCode)) throw new Error('Código de área inválido para almacenamiento');
  return path.join(baseDir, areaCode);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = {
  validateUpload,
  sha256Hex,
  sanitizeFilename,
  saveStoredFile,
  removeStoredFile,
  storedPath,
  areaDir,
  escapeHtml,
};
