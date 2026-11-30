-- 002_rename_area_codes.sql
-- Códigos alineados a los nombres oficiales: OBRAS pasa a
-- DESARROLLO_URBANO_RURAL y DESARROLLO_COMUNAL a
-- DESARROLLO_HUMANO_PROGRAMAS_SOCIALES. Las referencias son por id, así que
-- los expedientes históricos se conservan. Reejecutable (UPDATEs por código).
-- Nota: los directorios de archivos existentes bajo el código anterior deben
-- renombrarse a mano en adjuntos/.

UPDATE areas SET code = 'DESARROLLO_URBANO_RURAL' WHERE code = 'OBRAS';
UPDATE areas SET code = 'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES' WHERE code = 'DESARROLLO_COMUNAL';
