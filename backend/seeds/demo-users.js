'use strict';

const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { getPool, withTransaction, closePool } = require('../src/database/pool');
const { seed, MIN_PASSWORD_LENGTH } = require('./index');
const { AREAS } = require('./reference-data');

const DEFAULT_DEMO_PASSWORD = 'Demo12345';

// Solo áreas con frontend operativo. Se excluyen las áreas contenedoras (sin
// página propia) y SISTEMAS, que pertenece al administrador técnico.
const ACTIVE_AREA_CODES = new Set([
  'ALCALDIA',
  'MESA_DE_PARTES',
  'REGISTRO_CIVIL',
  'RENTAS',
  'TESORERIA',
  'DESARROLLO_URBANO_RURAL',
  'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES',
  'SEGURIDAD_CIUDADANA',
]);

// Usuarios cortos (una palabra, sin guiones bajos). Para áreas nuevas se usa
// la primera palabra del código en minúsculas.
const USERNAMES = {
  ALCALDIA: 'alcaldia',
  REGISTRO_CIVIL: 'registro',
  MESA_DE_PARTES: 'mesa',
  RENTAS: 'rentas',
  TESORERIA: 'tesoreria',
  DESARROLLO_URBANO_RURAL: 'durural',
  DESARROLLO_HUMANO_PROGRAMAS_SOCIALES: 'dhumano',
  SEGURIDAD_CIUDADANA: 'seguridad',
};

// Nombres ficticios de demostración, uno por área con página.
const FULL_NAMES = {
  ALCALDIA: 'Rosa Elvira Cáceres Vargas',
  REGISTRO_CIVIL: 'Lucía Beatriz Rojas Paredes',
  MESA_DE_PARTES: 'Carlos Eduardo Mendoza Ruiz',
  RENTAS: 'Víctor Hugo Palomino León',
  TESORERIA: 'Sandra Milagros Vega Córdova',
  DESARROLLO_URBANO_RURAL: 'Efraín Walter Cárdenas Ríos',
  DESARROLLO_HUMANO_PROGRAMAS_SOCIALES: 'Nancy Rosario Huerta Vilca',
  SEGURIDAD_CIUDADANA: 'Julio César Bazán Tello',
};

function roleCodeFor(areaCode) {
  // MESA_PARTES es exclusiva del área Mesa de Partes (acceso a todos los expedientes).
  if (areaCode === 'MESA_DE_PARTES') return 'MESA_PARTES';
  if (areaCode === 'TESORERIA') return 'ADMINISTRATIVO';
  return 'OPERADOR';
}

/** Usuarios demo derivados del catálogo de áreas, para no quedar desincronizados. */
function demoUsers() {
  return AREAS
    .filter((a) => ACTIVE_AREA_CODES.has(a.code))
    .map((a) => ({
      areaCode: a.code,
      username: USERNAMES[a.code] || a.code.toLowerCase().split('_')[0],
      fullName: FULL_NAMES[a.code] || `${a.name} (demo)`,
      roleCode: roleCodeFor(a.code),
    }));
}

/**
 * Inserta los usuarios demo de forma idempotente: si el usuario ya existe no se
 * restablece su contraseña, pero se corrige su rol (p. ej. MESA_PARTES solo
 * corresponde a Mesa de Partes). Todos quedan con must_change_password = 0.
 */
async function seedDemoUsers({ password = DEFAULT_DEMO_PASSWORD } = {}) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`La contraseña demo debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
  }

  const users = demoUsers();
  // bcrypt es costoso: se calcula fuera de la transacción (misma convención que seeds/index.js).
  const hashes = new Map();
  for (const u of users) {
    hashes.set(u.username, await bcrypt.hash(password, config.bcryptCost));
  }

  return withTransaction(async (conn) => {
    let created = 0;
    let skipped = 0;
    let repaired = 0;
    for (const u of users) {
      const [role] = await conn.execute('SELECT id FROM roles WHERE code = ?', [u.roleCode]);
      if (!role) {
        throw new Error(`Falta el rol ${u.roleCode} para ${u.username}; ejecute primero npm run seed`);
      }
      const existing = await conn.execute('SELECT id, role_id FROM users WHERE username = ?', [u.username]);
      if (existing.length > 0) {
        // Repara el rol de usuarios demo ya creados; no toca contraseña ni áreas.
        if (Number(existing[0].role_id) !== Number(role.id)) {
          await conn.execute('UPDATE users SET role_id = ? WHERE id = ?', [role.id, existing[0].id]);
          repaired++;
        }
        skipped++;
        continue;
      }
      const [area] = await conn.execute('SELECT id FROM areas WHERE code = ?', [u.areaCode]);
      if (!area) {
        throw new Error(`Falta el área ${u.areaCode} para ${u.username}; ejecute primero npm run seed`);
      }
      const result = await conn.execute(
        `INSERT INTO users (username, password_hash, full_name, role_id, must_change_password)
         VALUES (?, ?, ?, ?, 0)`,
        [u.username, hashes.get(u.username), u.fullName, role.id],
      );
      await conn.execute('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [result.insertId, area.id]);
      created++;
    }
    return { created, skipped, repaired, total: users.length };
  });
}

module.exports = { seedDemoUsers, demoUsers, roleCodeFor, USERNAMES, DEFAULT_DEMO_PASSWORD, ACTIVE_AREA_CODES };

if (require.main === module) {
  (async () => {
    // Garantiza áreas y roles sin crear el administrador técnico.
    await seed();
    const password = process.env.SEED_DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD;
    const result = await seedDemoUsers({ password });
    console.log(JSON.stringify(result));
    if (result.skipped) console.log(`${result.skipped} usuario(s) ya existían; contraseñas y áreas intactas.`);
    if (result.repaired) console.log(`${result.repaired} rol(es) corregidos.`);
    if (!process.env.SEED_DEMO_PASSWORD) console.log('Se usó la contraseña demo por defecto (no se muestra).');
  })()
    .catch((err) => {
      console.error(`Error en seed demo: ${err.message}`);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
