-- 001_baseline.sql
-- Esquema base unificado (sustituye a las antiguas 001-022): cada tabla se
-- define directamente en su estado final, sin crear-para-modificar-después.
-- Solo para bases de datos nuevas (el usuario eliminó la anterior). Todas las
-- sentencias son CREATE TABLE IF NOT EXISTS, válidas en MySQL y MariaDB.

-- Base de seguridad: áreas (con jerarquía), roles, permisos, usuarios,
-- asignación usuario-área y auditoría.
CREATE TABLE IF NOT EXISTS areas (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(40) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NULL,
  parent_id INT UNSIGNED NULL,
  area_type ENUM('AREA', 'SUBAREA') NOT NULL DEFAULT 'AREA',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_areas_code (code),
  KEY idx_areas_parent (parent_id),
  CONSTRAINT fk_areas_parent FOREIGN KEY (parent_id) REFERENCES areas (id)
  -- Sin CHECK anti-auto-referencia (MySQL lo prohíbe sobre AUTO_INCREMENT):
  -- lo valida el backend en POST /api/areas (parentCode != code).
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS roles (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(40) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NULL,
  is_system TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(80) NOT NULL,
  description VARCHAR(255) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_permissions_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INT UNSIGNED NOT NULL,
  permission_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  KEY idx_role_permissions_permission (permission_id),
  CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE,
  CONSTRAINT fk_role_permissions_permission FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(50) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(150) NULL,
  role_id INT UNSIGNED NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  failed_login_attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until DATETIME(3) NULL,
  last_login_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by INT UNSIGNED NULL,
  updated_by INT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_role (role_id),
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles (id),
  CONSTRAINT fk_users_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_users_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_areas (
  user_id INT UNSIGNED NOT NULL,
  area_id INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, area_id),
  KEY idx_user_areas_area (area_id),
  CONSTRAINT fk_user_areas_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_areas_area FOREIGN KEY (area_id) REFERENCES areas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Auditoría de solo inserción (a nivel de aplicación). El usuario se conserva como texto
-- aunque luego se elimine la cuenta.
CREATE TABLE IF NOT EXISTS audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NULL,
  username_snapshot VARCHAR(50) NULL,
  action VARCHAR(60) NOT NULL,
  entity_type VARCHAR(60) NULL,
  entity_id VARCHAR(64) NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  details JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_created (created_at),
  KEY idx_audit_user (user_id, created_at),
  KEY idx_audit_entity (entity_type, entity_id),
  KEY idx_audit_action (action, created_at),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sesiones del servidor. El identificador almacenado es el SHA-256 del token de la cookie:
-- una filtración de la base de datos no permite suplantar sesiones.
CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(64) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  csrf_token VARCHAR(64) NOT NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_sessions_user (user_id),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Catálogo de trámites (con pago informativo y provisional) y solicitantes.
-- El código del trámite (TRM-0001, ...) se genera en el backend con la tabla
-- procedure_code_seq: nunca se reutiliza. Los importes usan DECIMAL, nunca float.
CREATE TABLE IF NOT EXISTS procedure_code_seq (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS procedure_catalog (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  name VARCHAR(200) NOT NULL,
  description VARCHAR(1000) NULL,
  area_id INT UNSIGNED NOT NULL,
  requirements TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  requiere_pago TINYINT(1) NOT NULL DEFAULT 0,
  monto DECIMAL(12, 2) NULL,
  moneda CHAR(3) NOT NULL DEFAULT 'PEN',
  concepto_pago VARCHAR(200) NULL,
  created_by INT UNSIGNED NULL,
  updated_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_procedure_catalog_code (code),
  KEY idx_procedure_catalog_area (area_id, is_active),
  CONSTRAINT fk_procedure_catalog_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_procedure_catalog_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_procedure_catalog_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS applicants (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_type ENUM('NATURAL', 'JURIDICA') NOT NULL,
  doc_type VARCHAR(20) NOT NULL,
  doc_number VARCHAR(20) NOT NULL,
  full_name VARCHAR(200) NOT NULL,
  representative VARCHAR(200) NULL,
  phone VARCHAR(30) NULL,
  email VARCHAR(150) NULL,
  address VARCHAR(300) NULL,
  created_by INT UNSIGNED NULL,
  updated_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_applicants_doc (doc_type, doc_number),
  KEY idx_applicants_name (full_name),
  CONSTRAINT fk_applicants_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_applicants_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Expedientes (MDM-2026-000001, ...) e historial de estados.
-- Sin RECIBIDO ni derivación automática: el registro nace PENDIENTE y
-- DERIVADO solo existe por derivación manual.
CREATE TABLE IF NOT EXISTS record_number_seq (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS records (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  record_number VARCHAR(20) NOT NULL,
  applicant_id INT UNSIGNED NOT NULL,
  procedure_id INT UNSIGNED NOT NULL,
  procedure_code VARCHAR(20) NOT NULL,
  procedure_name VARCHAR(200) NOT NULL,
  area_id INT UNSIGNED NOT NULL,
  subject VARCHAR(300) NOT NULL,
  description TEXT NOT NULL,
  presented_doc_type VARCHAR(40) NULL,
  presented_doc_number VARCHAR(60) NULL,
  doc_date DATE NULL,
  folio_count SMALLINT UNSIGNED NULL,
  observations TEXT NULL,
  received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  received_by INT UNSIGNED NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'PENDIENTE',
  result TEXT NULL,
  closed_at DATETIME(3) NULL,
  closed_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_records_number (record_number),
  KEY idx_records_status (status),
  KEY idx_records_area (area_id, status),
  KEY idx_records_applicant (applicant_id),
  KEY idx_records_procedure (procedure_id),
  KEY idx_records_received (received_at),
  CONSTRAINT fk_records_applicant FOREIGN KEY (applicant_id) REFERENCES applicants (id),
  CONSTRAINT fk_records_procedure FOREIGN KEY (procedure_id) REFERENCES procedure_catalog (id),
  CONSTRAINT fk_records_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_records_received_by FOREIGN KEY (received_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_records_closed_by FOREIGN KEY (closed_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS record_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  record_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(40) NULL,
  to_status VARCHAR(40) NOT NULL,
  changed_by INT UNSIGNED NULL,
  changed_by_username VARCHAR(50) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_record_history_record (record_id, id),
  CONSTRAINT fk_record_history_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE CASCADE,
  CONSTRAINT fk_record_history_user FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Derivaciones entre áreas con estado propio del envío (ENVIADA/ACEPTADA/RECHAZADA),
-- separado del estado global del documento. Un único expediente durante todo el proceso.
CREATE TABLE IF NOT EXISTS derivations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  record_id BIGINT UNSIGNED NOT NULL,
  from_area_id INT UNSIGNED NOT NULL,
  to_area_id INT UNSIGNED NOT NULL,
  status ENUM('ENVIADA', 'ACEPTADA', 'RECHAZADA') NOT NULL DEFAULT 'ENVIADA',
  reason VARCHAR(1000) NOT NULL,
  derived_by INT UNSIGNED NULL,
  derived_by_username VARCHAR(50) NULL,
  received_at DATETIME(3) NULL,
  received_by INT UNSIGNED NULL,
  received_by_username VARCHAR(50) NULL,
  rejected_at DATETIME(3) NULL,
  rejected_by INT UNSIGNED NULL,
  rejected_by_username VARCHAR(50) NULL,
  reject_reason VARCHAR(1000) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_derivations_record (record_id, id),
  CONSTRAINT fk_derivations_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE CASCADE,
  CONSTRAINT fk_derivations_from_area FOREIGN KEY (from_area_id) REFERENCES areas (id),
  CONSTRAINT fk_derivations_to_area FOREIGN KEY (to_area_id) REFERENCES areas (id),
  CONSTRAINT fk_derivations_derived_by FOREIGN KEY (derived_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_derivations_received_by FOREIGN KEY (received_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Documentos adjuntos con tipado (VOUCHER_PAGO, SUBSANACION, ANEXO, PRINCIPAL).
-- Los archivos se guardan fuera de directorios públicos con nombre aleatorio;
-- la descarga solo ocurre por endpoint protegido.
CREATE TABLE IF NOT EXISTS documents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  record_id BIGINT UNSIGNED NOT NULL,
  stored_name VARCHAR(64) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  doc_type ENUM('PRINCIPAL', 'ANEXO', 'SUBSANACION', 'VOUCHER_PAGO') NOT NULL DEFAULT 'ANEXO',
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  uploaded_by INT UNSIGNED NULL,
  uploaded_by_username VARCHAR(50) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_documents_stored (stored_name),
  KEY idx_documents_record (record_id, id),
  KEY idx_documents_record_type (record_id, doc_type),
  CONSTRAINT fk_documents_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE CASCADE,
  CONSTRAINT fk_documents_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Módulos funcionales de las áreas (registros básicos, sin contabilidad ni
-- competencias no confirmadas). Los códigos (ARCH-0001, TES-0001, ...) se
-- generan en el backend con la secuencia compartida module_code_seq.
CREATE TABLE IF NOT EXISTS module_code_seq (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS archive_references (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  title VARCHAR(300) NOT NULL,
  location VARCHAR(200) NOT NULL,
  description TEXT NULL,
  record_id BIGINT UNSIGNED NULL,
  area_id INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NULL,
  updated_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_archive_code (code),
  KEY idx_archive_area (area_id),
  CONSTRAINT fk_archive_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE SET NULL,
  CONSTRAINT fk_archive_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_archive_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_archive_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS treasury_operations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  operation_type ENUM('INGRESO', 'EGRESO') NOT NULL,
  concept VARCHAR(300) NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  operation_date DATE NOT NULL,
  observations TEXT NULL,
  area_id INT UNSIGNED NOT NULL,
  registered_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_treasury_code (code),
  KEY idx_treasury_area_date (area_id, operation_date),
  CONSTRAINT fk_treasury_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_treasury_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rent_records (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  taxpayer_name VARCHAR(200) NOT NULL,
  taxpayer_doc VARCHAR(20) NOT NULL,
  concept VARCHAR(300) NOT NULL,
  period VARCHAR(7) NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  status ENUM('PENDIENTE', 'PAGADO', 'ANULADO') NOT NULL DEFAULT 'PENDIENTE',
  observations TEXT NULL,
  area_id INT UNSIGNED NOT NULL,
  registered_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_rent_code (code),
  KEY idx_rent_area_status (area_id, status),
  KEY idx_rent_taxpayer (taxpayer_doc),
  CONSTRAINT fk_rent_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_rent_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS technical_activities (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  activity_type ENUM('MANTENIMIENTO', 'SANEAMIENTO', 'INFRAESTRUCTURA', 'SERVICIO_PUBLICO') NOT NULL,
  title VARCHAR(300) NOT NULL,
  description TEXT NULL,
  status ENUM('PROGRAMADA', 'EN_EJECUCION', 'EJECUTADA', 'OBSERVADA') NOT NULL DEFAULT 'PROGRAMADA',
  result TEXT NULL,
  record_id BIGINT UNSIGNED NULL,
  executed_at DATE NULL,
  area_id INT UNSIGNED NOT NULL,
  registered_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_works_code (code),
  KEY idx_works_area_status (area_id, status),
  CONSTRAINT fk_works_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE SET NULL,
  CONSTRAINT fk_works_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_works_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS community_organizations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  name VARCHAR(200) NOT NULL,
  organization_type VARCHAR(100) NOT NULL,
  representative VARCHAR(200) NULL,
  phone VARCHAR(30) NULL,
  address VARCHAR(300) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  area_id INT UNSIGNED NOT NULL,
  registered_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_community_org_code (code),
  KEY idx_community_org_area (area_id, is_active),
  CONSTRAINT fk_community_org_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_community_org_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS community_activities (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  kind ENUM('PROGRAMA', 'APOYO') NOT NULL,
  title VARCHAR(300) NOT NULL,
  description TEXT NULL,
  status ENUM('PLANIFICADA', 'EN_CURSO', 'FINALIZADA', 'CANCELADA') NOT NULL DEFAULT 'PLANIFICADA',
  result TEXT NULL,
  organization_id INT UNSIGNED NULL,
  activity_date DATE NULL,
  area_id INT UNSIGNED NOT NULL,
  registered_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_community_act_code (code),
  KEY idx_community_act_area (area_id, status),
  CONSTRAINT fk_community_act_org FOREIGN KEY (organization_id) REFERENCES community_organizations (id) ON DELETE SET NULL,
  CONSTRAINT fk_community_act_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_community_act_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS security_incidents (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  title VARCHAR(300) NOT NULL,
  description TEXT NOT NULL,
  classification ENUM('ROBO', 'ALTERCADO', 'EMERGENCIA', 'VIAL', 'OTRO') NOT NULL,
  status ENUM('REGISTRADA', 'EN_ATENCION', 'RESUELTA', 'DESESTIMADA') NOT NULL DEFAULT 'REGISTRADA',
  priority ENUM('BAJA', 'MEDIA', 'ALTA') NOT NULL DEFAULT 'MEDIA',
  assigned_to INT UNSIGNED NULL,
  result TEXT NULL,
  occurred_at DATETIME NULL,
  area_id INT UNSIGNED NOT NULL,
  registered_by INT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_incident_code (code),
  KEY idx_incident_area_status (area_id, status),
  CONSTRAINT fk_incident_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_incident_assigned FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_incident_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS security_incident_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  incident_id INT UNSIGNED NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NOT NULL,
  changed_by INT UNSIGNED NULL,
  changed_by_username VARCHAR(50) NULL,
  notes TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_incident_history_incident (incident_id, id),
  CONSTRAINT fk_incident_history_incident FOREIGN KEY (incident_id) REFERENCES security_incidents (id) ON DELETE CASCADE,
  CONSTRAINT fk_incident_history_user FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alcaldia_decisions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  decision_type ENUM('PROPUESTA', 'OBSERVACION', 'DECISION') NOT NULL,
  title VARCHAR(300) NOT NULL,
  content TEXT NOT NULL,
  record_id BIGINT UNSIGNED NULL,
  area_id INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NULL,
  created_by_username VARCHAR(50) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_decision_code (code),
  KEY idx_decision_area (area_id),
  CONSTRAINT fk_decision_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE SET NULL,
  CONSTRAINT fk_decision_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_decision_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Gestión documental institucional (documentos NO asociados a expedientes).
CREATE TABLE IF NOT EXISTS institutional_documents (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(20) NOT NULL,
  title VARCHAR(300) NOT NULL,
  doc_type ENUM('PLANO', 'MAPA', 'FORMATO', 'MANUAL', 'OTRO') NOT NULL,
  description TEXT NULL,
  origin VARCHAR(200) NOT NULL,
  area_id INT UNSIGNED NOT NULL,
  stored_name VARCHAR(160) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  registered_by INT UNSIGNED NULL,
  registered_by_username VARCHAR(50) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_institutional_code (code),
  UNIQUE KEY uq_institutional_stored (stored_name),
  KEY idx_institutional_area (area_id, id),
  CONSTRAINT fk_institutional_area FOREIGN KEY (area_id) REFERENCES areas (id),
  CONSTRAINT fk_institutional_registered_by FOREIGN KEY (registered_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Subsanación formal de trámites externos (motivo, respuesta, anexo SUBSANACION).
-- due_at es informativo; la notificación al ciudadano sigue siendo manual.
CREATE TABLE IF NOT EXISTS record_observations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  record_id BIGINT UNSIGNED NOT NULL,
  detail TEXT NOT NULL,
  requires_file TINYINT(1) NOT NULL DEFAULT 0,
  due_at DATE NULL,
  created_by INT UNSIGNED NULL,
  created_by_username VARCHAR(50) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  response TEXT NULL,
  responded_by INT UNSIGNED NULL,
  responded_by_username VARCHAR(50) NULL,
  responded_at DATETIME(3) NULL,
  document_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  KEY idx_observations_record (record_id, id),
  CONSTRAINT fk_observations_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE CASCADE,
  CONSTRAINT fk_observations_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_observations_responded_by FOREIGN KEY (responded_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_observations_document FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Validación de pagos por Tesorería (el voucher solo no basta). El estado
-- vigente es la última fila por expediente (historial conservado).
CREATE TABLE IF NOT EXISTS record_payment_validations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  record_id BIGINT UNSIGNED NOT NULL,
  document_id BIGINT UNSIGNED NULL,
  operation_ref VARCHAR(100) NULL,
  paid_at DATE NULL,
  amount DECIMAL(12, 2) NULL,
  currency CHAR(3) NOT NULL DEFAULT 'PEN',
  entity_channel VARCHAR(150) NULL,
  concepto VARCHAR(200) NULL,
  status ENUM('PENDIENTE', 'CONFIRMADO', 'OBSERVADO', 'RECHAZADO') NOT NULL DEFAULT 'PENDIENTE',
  notes TEXT NULL,
  created_by INT UNSIGNED NULL,
  created_by_username VARCHAR(50) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_payment_validations_record (record_id, id),
  CONSTRAINT fk_payment_validations_record FOREIGN KEY (record_id) REFERENCES records (id) ON DELETE CASCADE,
  CONSTRAINT fk_payment_validations_document FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE SET NULL,
  CONSTRAINT fk_payment_validations_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
