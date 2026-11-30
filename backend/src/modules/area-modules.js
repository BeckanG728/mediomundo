'use strict';

const { getPool } = require('../database/pool');
const { forbidden, badRequest } = require('../utils/errors');

/** Genera un código con prefijo (ARCH-0001, ...) desde la secuencia compartida. */
async function nextCode(conn, prefix) {
  const seq = await conn.execute('INSERT INTO module_code_seq VALUES ()');
  return `${prefix}-${String(seq.insertId).padStart(4, '0')}`;
}

async function areaIdOf(conn, areaCode) {
  const [area] = await conn.execute('SELECT id, is_active FROM areas WHERE code = ?', [areaCode]);
  if (!area) throw badRequest(`El área ${areaCode} no existe`);
  return area;
}

/** Exige pertenencia al área del módulo (la lectura global no basta en módulos). */
function requireAreaMember(auth, areaCode) {
  if (!auth.areaCodes.includes(areaCode)) {
    throw forbidden(`La operación corresponde al área ${areaCode}`);
  }
}

// Matriz rol → áreas asignables. Evita errores como un ADMIN-TI en un área operativa.
// Es la única fuente: el backend la aplica y la expone para los formularios.
// Excepciones documentadas: MESA_DE_PARTES, REGISTRO_CIVIL, SEGURIDAD_CIUDADANA,
// TESORERIA, CONTABILIDAD, LOGISTICA y RECURSOS_HUMANOS son subáreas asignables
// por matriz confirmada (destinos y tareas de la Oficina de Administración);
// el resto de subáreas no es asignable.
// ADMINISTRATIVO en CONTABILIDAD/LOGISTICA/RECURSOS_HUMANOS parte sin efecto
// operativo en Etapa 1 (sin procedimientos ni módulos; payments.validate
// exige pertenencia a TESORERIA).
const ROLE_AREAS = Object.freeze({
  'ADMIN-TI': Object.freeze(['SISTEMAS']),
  MESA_PARTES: Object.freeze(['MESA_DE_PARTES']),
  OPERADOR: Object.freeze(['ALCALDIA', 'SEGURIDAD_CIUDADANA', 'REGISTRO_CIVIL', 'RENTAS', 'DESARROLLO_URBANO_RURAL', 'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES']),
  ADMINISTRATIVO: Object.freeze(['TESORERIA', 'CONTABILIDAD', 'LOGISTICA', 'RECURSOS_HUMANOS']),
});

// Destinos habilitados del catálogo y las derivaciones (trámites externos,
// Etapa 1). Tesorería interviene por tarea complementaria, no como destino.
const ENABLED_DESTINATIONS = Object.freeze([
  'ALCALDIA', 'SEGURIDAD_CIUDADANA', 'REGISTRO_CIVIL', 'RENTAS', 'DESARROLLO_URBANO_RURAL', 'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES',
]);

/** Devuelve los códigos de área fuera de la matriz (vacío = compatible).
 *  Retorna `null` si el rol no existe en la matriz: el llamador debe denegar
 *  la operación (fail-closed, nunca conceder por omisión). */
function areasOutOfRole(roleCode, areaCodes) {
  const allowed = ROLE_AREAS[roleCode];
  if (!allowed) return null;
  return [...new Set(areaCodes)].filter((c) => !allowed.includes(c));
}

async function moduleAreaId(conn, areaCode) {
  const area = await areaIdOf(conn, areaCode);
  if (!area.is_active) throw badRequest(`El área ${areaCode} está inactiva`);
  return area.id;
}

async function countTotal(table, where = '', params = []) {
  const [{ total }] = await getPool().query(`SELECT COUNT(*) AS total FROM ${table} ${where}`, params);
  return Number(total);
}

module.exports = { nextCode, areaIdOf, moduleAreaId, requireAreaMember, countTotal, ROLE_AREAS, areasOutOfRole, ENABLED_DESTINATIONS };
