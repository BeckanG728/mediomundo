'use strict';

/** Inserta una fila en audit_log. Acepta una conexión (transacción) o el pool. */
async function audit(connOrPool, entry) {
  const {
    userId = null,
    username = null,
    action,
    entityType = null,
    entityId = null,
    ip = null,
    userAgent = null,
    details = null,
  } = entry;
  if (!action) throw new Error('audit requiere action');
  await connOrPool.execute(
    `INSERT INTO audit_log (user_id, username_snapshot, action, entity_type, entity_id, ip_address, user_agent, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      username,
      action,
      entityType,
      entityId !== null && entityId !== undefined ? String(entityId) : null,
      ip,
      userAgent ? String(userAgent).slice(0, 255) : null,
      details ? JSON.stringify(details) : null,
    ],
  );
}

function requestMeta(req) {
  return {
    ip: req.ip || null,
    userAgent: req.get('User-Agent') || null,
  };
}

module.exports = { audit, requestMeta };
