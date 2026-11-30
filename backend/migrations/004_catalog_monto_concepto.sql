-- 004_catalog_monto_concepto.sql
-- El concepto de pago se elimina del catálogo (no se usa en ningún flujo).
-- Sin pago el monto es 0 (normalizado, nunca NULL): la validación de pagos y
-- el ingreso automático toman siempre el valor del trámite.
-- Reejecutable (backfill idempotente + ALTER directos).

UPDATE procedure_catalog SET monto = 0 WHERE requiere_pago = 0 AND monto IS NULL;

ALTER TABLE procedure_catalog MODIFY COLUMN monto DECIMAL(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE procedure_catalog DROP COLUMN concepto_pago;
