'use strict';

const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { getPool, withTransaction, closePool } = require('../src/database/pool');
const { AREAS, PERMISSIONS, ROLES } = require('./reference-data');

const MIN_PASSWORD_LENGTH = 8;

/**
 * Carga datos de referencia de forma idempotente y aditiva: nunca elimina ni sobrescribe
 * permisos que el administrador haya ajustado después. Crea el administrador técnico inicial
 * solo si se proporcionan credenciales y el usuario no existe.
 */
async function seed({ adminUsername, adminPassword } = {}) {
  if (adminPassword && adminPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`La contraseña inicial debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
  }
  // El hash se calcula fuera de la transacción para no mantenerla abierta durante bcrypt.
  const adminHash = adminUsername && adminPassword ? await bcrypt.hash(adminPassword, config.bcryptCost) : null;

  return withTransaction(async (conn) => {
    for (const a of AREAS) {
      await conn.execute(
        `INSERT INTO areas (code, name, description, area_type) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), area_type = VALUES(area_type)`,
        [a.code, a.name, a.description, a.type || 'AREA'],
      );
    }
    for (const a of AREAS.filter((x) => x.parent)) {
      await conn.execute(
        `UPDATE areas c JOIN areas p ON p.code = ?
          SET c.parent_id = p.id WHERE c.code = ?`,
        [a.parent, a.code],
      );
    }
    for (const [code, description] of PERMISSIONS) {
      await conn.execute(
        'INSERT INTO permissions (code, description) VALUES (?, ?) ON DUPLICATE KEY UPDATE description = VALUES(description)',
        [code, description],
      );
    }
    const knownPermissions = new Set(PERMISSIONS.map(([code]) => code));
    for (const role of ROLES) {
      await conn.execute(
        `INSERT INTO roles (code, name, description, is_system) VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
        [role.code, role.name, role.description],
      );
      for (const permission of role.permissions) {
        if (!knownPermissions.has(permission)) {
          throw new Error(`El rol ${role.code} referencia un permiso inexistente: ${permission}`);
        }
        await conn.execute(
          `INSERT IGNORE INTO role_permissions (role_id, permission_id)
           SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ? WHERE r.code = ?`,
          [permission, role.code],
        );
      }
    }

    let adminCreated = false;
    if (adminHash) {
      const existing = await conn.execute('SELECT id FROM users WHERE username = ?', [adminUsername]);
      if (existing.length === 0) {
        const [role] = await conn.execute('SELECT id FROM roles WHERE code = ?', ['ADMIN-TI']);
        const [area] = await conn.execute('SELECT id FROM areas WHERE code = ?', ['SISTEMAS']);
        const result = await conn.execute(
          `INSERT INTO users (username, password_hash, full_name, role_id, must_change_password)
           VALUES (?, ?, ?, ?, 1)`,
          [adminUsername, adminHash, 'Administrador técnico', role.id],
        );
        await conn.execute('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [result.insertId, area.id]);
        adminCreated = true;
      }
    }
    return { areas: AREAS.length, permissions: PERMISSIONS.length, roles: ROLES.length, adminCreated };
  });
}

module.exports = { seed, MIN_PASSWORD_LENGTH };

if (require.main === module) {
  seed({
    adminUsername: process.env.SEED_ADMIN_USERNAME,
    adminPassword: process.env.SEED_ADMIN_PASSWORD,
  })
    .then((result) => {
      console.log(JSON.stringify(result));
      if (!result.adminCreated) {
        console.log('No se creó administrador (ya existe o no se definió SEED_ADMIN_PASSWORD).');
      }
    })
    .catch((err) => {
      console.error(`Error en seed: ${err.message}`);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
