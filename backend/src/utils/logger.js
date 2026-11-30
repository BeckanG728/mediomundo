'use strict';

// Registro del backend: escribe a la consola y, además, a un archivo por día
// (`backend/logs/app-AAAA-MM-DD.log`, o `LOG_DIR` si se define). Sin dependencias.
// En el entorno de pruebas no escribe archivos (para no ensuciar la salida).
const fs = require('fs');
const path = require('path');

let currentDay = null;
let stream = null;

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function logDir() {
  return process.env.LOG_DIR
    ? path.resolve(process.env.LOG_DIR)
    : path.resolve(__dirname, '..', '..', 'logs');
}

function getStream() {
  if (process.env.NODE_ENV === 'test') return null;
  const day = dayKey();
  if (stream && day === currentDay) return stream;
  try {
    if (stream) stream.end();
    fs.mkdirSync(logDir(), { recursive: true });
    stream = fs.createWriteStream(path.join(logDir(), `app-${day}.log`), { flags: 'a' });
    currentDay = day;
  } catch {
    stream = null; // si no se puede escribir a archivo, no interrumpe la app
  }
  return stream;
}

function toText(value) {
  if (value instanceof Error) return value.stack || value.message;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function write(level, args) {
  const line = `${new Date().toISOString()} [${level}] ${args.map(toText).join(' ')}`;
  if (level === 'ERROR') console.error(line);
  else console.log(line);
  const out = getStream();
  if (out) out.write(`${line}\n`);
}

module.exports = {
  info: (...args) => write('INFO', args),
  warn: (...args) => write('WARN', args),
  error: (...args) => write('ERROR', args),
};
