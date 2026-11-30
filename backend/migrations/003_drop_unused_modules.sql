-- 003_drop_unused_modules.sql
-- Retira los módulos sin UI (tesorería manual, rentas, actividades técnicas,
-- organizaciones/actividades comunitarias, decisiones, documentos
-- institucionales, archivo y rutas de solicitantes). Se conservan las tablas
-- que usa el flujo vivo: applicants (creación de expedientes), record_observations
-- (subsanación), security_incidents* (Seguridad Ciudadana), treasury_operations
-- (solo ingresos automáticos de pagos confirmados) y record_payment_validations.
-- Reejecutable (DROP IF EXISTS + DELETE por código). La tabla role_permissions
-- limpia sus filas por ON DELETE CASCADE.
-- Nota: los seeds son aditivos; por eso los permisos retirados se borran aquí.

DROP TABLE IF EXISTS community_activities;
DROP TABLE IF EXISTS community_organizations;
DROP TABLE IF EXISTS technical_activities;
DROP TABLE IF EXISTS rent_records;
DROP TABLE IF EXISTS alcaldia_decisions;
DROP TABLE IF EXISTS institutional_documents;
DROP TABLE IF EXISTS archive_references;

DELETE FROM permissions WHERE code IN (
  'institutional.read', 'institutional.write',
  'decisions.write',
  'archive.manage',
  'applicants.read', 'applicants.write'
);
