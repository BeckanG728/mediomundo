'use strict';

// Migración única de archivos preexistentes a la jerarquía simulada:
//   backend/storage/documents/* -> backend/adjuntos/<AREA>/
//
// Uso (backend DETENIDO):  node scripts/migrar-almacen.js
// Verifica SHA-256 de cada archivo movido contra la BD y aborta si algo no cuadra.

const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { getPool, closePool } = require('../src/database/pool');
const { areaDir } = require('../src/utils/files');
const crypto = require('crypto');

const OLD_DOCS = path.resolve(__dirname, '../storage/documents');

function sha256File(full) {
  return crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
}

async function main() {
  const pool = getPool();
  let moved = 0;

  if (fs.existsSync(OLD_DOCS)) {
    const rows = await pool.query(
      `SELECT d.stored_name, d.sha256, a.code AS area_code
       FROM documents d JOIN records r ON r.id = d.record_id JOIN areas a ON a.id = r.area_id`,
    );
    const byName = new Map(rows.map((r) => [r.stored_name, r]));
    for (const name of await fs.promises.readdir(OLD_DOCS)) {
      const src = path.join(OLD_DOCS, name);
      if (!fs.statSync(src).isFile()) continue;
      const meta = byName.get(name);
      if (!meta) {
        console.log(`huérfano (se deja): ${name}`);
        continue;
      }
      if (sha256File(src) !== meta.sha256) throw new Error(`SHA-256 distinto en ${name}; migración abortada`);
      const destDir = areaDir(config.documents.storageDir, meta.area_code);
      await fs.promises.mkdir(destDir, { recursive: true });
      const dest = path.join(destDir, name);
      if (fs.existsSync(dest)) throw new Error(`Destino ya existe: ${dest}`);
      await fs.promises.rename(src, dest);
      moved += 1;
    }
  }

  console.log(`Migración de almacén completa: ${moved} archivo(s) movidos.`);
  await closePool();
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
