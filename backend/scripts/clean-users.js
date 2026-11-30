'use strict';

// Borra TODAS las filas de users (incluido el administrador). Destructivo.
// Para volver a poblar la tabla, ejecutar después: npm run seed:demo
//
// Uso:  npm run clean:users

const { getPool, withTransaction, closePool } = require('../src/database/pool');

async function countUsers() {
  const [row] = await getPool().query('SELECT COUNT(*) AS n FROM users');
  return Number(row.n);
}

/** Elimina todos los usuarios y devuelve el número de filas borradas. */
async function cleanUsers() {
  const total = await countUsers();
  // DELETE (no TRUNCATE): MariaDB rechaza TRUNCATE cuando hay FK que referencian users.
  // Las FK existentes son ON DELETE SET NULL / CASCADE, así que no quedan huérfanos.
  const deleted = await withTransaction(async (conn) => {
    const result = await conn.query('DELETE FROM users');
    return Number(result.affectedRows === undefined ? total : result.affectedRows);
  });
  return { deleted };
}

module.exports = { cleanUsers };

if (require.main === module) {
  cleanUsers()
    .then((result) => {
      console.log(JSON.stringify(result));
      console.log(
        `Eliminados ${result.deleted} usuario(s). ` +
        'Para insertar los usuarios demo ejecute: npm run seed:demo',
      );
    })
    .catch((err) => {
      console.error(`Error limpiando usuarios: ${err.message}`);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
