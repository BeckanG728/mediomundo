'use strict';

// Datos de referencia del sistema. Son datos institucionales ficticios para el laboratorio
// académico, no un catálogo oficial aprobado.

const AREAS = [
  { code: 'ALCALDIA', name: 'Alcaldía', description: 'Supervisión y decisiones administrativas', type: 'AREA' },
  { code: 'GERENCIA_MUNICIPAL', name: 'Gerencia Municipal', description: 'Interviene solo cuando el procedimiento externo requiera sus atribuciones', type: 'AREA', parent: 'ALCALDIA' },
  { code: 'SECRETARIA', name: 'Secretaría General', description: 'Registro Civil, Mesa de Partes e Imagen Institucional', type: 'AREA', parent: 'GERENCIA_MUNICIPAL' },
  { code: 'REGISTRO_CIVIL', name: 'Registro Civil', description: 'Subárea de Secretaría General; atiende trámites externos de su competencia', type: 'SUBAREA', parent: 'SECRETARIA' },
  { code: 'MESA_DE_PARTES', name: 'Mesa de Partes', description: 'Unidad de recepción y registro de Secretaría General', type: 'SUBAREA', parent: 'SECRETARIA' },
  { code: 'IMAGEN_INSTITUCIONAL', name: 'Imagen Institucional', description: 'Subárea de Secretaría General (sin operaciones propias en Etapa 1)', type: 'SUBAREA', parent: 'SECRETARIA' },
  { code: 'ADMINISTRACION', name: 'Oficina de Administración', description: 'Tesorería, contabilidad, logística y recursos humanos (sin módulos especializados en Etapa 1)', type: 'AREA', parent: 'GERENCIA_MUNICIPAL' },
  { code: 'TESORERIA', name: 'Tesorería', description: 'Subárea de la Oficina de Administración: valida pagos externos (sin contabilidad integral)', type: 'SUBAREA', parent: 'ADMINISTRACION' },
  { code: 'CONTABILIDAD', name: 'Contabilidad', description: 'Subárea de la Oficina de Administración (sin módulo especializado en Etapa 1)', type: 'SUBAREA', parent: 'ADMINISTRACION' },
  { code: 'LOGISTICA', name: 'Logística', description: 'Subárea de la Oficina de Administración (sin módulo especializado en Etapa 1)', type: 'SUBAREA', parent: 'ADMINISTRACION' },
  { code: 'RECURSOS_HUMANOS', name: 'Recursos Humanos', description: 'Subárea de la Oficina de Administración (sin módulo especializado en Etapa 1)', type: 'SUBAREA', parent: 'ADMINISTRACION' },
  { code: 'RENTAS', name: 'Rentas y Administración Tributaria', description: 'Atiende trámites externos de su competencia', type: 'AREA', parent: 'GERENCIA_MUNICIPAL' },
  { code: 'DESARROLLO_URBANO_RURAL', name: 'Desarrollo Urbano y Rural', description: 'Mantenimiento, saneamiento, infraestructura y servicios públicos', type: 'AREA', parent: 'GERENCIA_MUNICIPAL' },
  { code: 'DESARROLLO_HUMANO_PROGRAMAS_SOCIALES', name: 'Desarrollo Humano y Programas Sociales', description: 'Organizaciones, programas y apoyo comunitario', type: 'AREA', parent: 'GERENCIA_MUNICIPAL' },
  { code: 'SERVICIO_PUBLICO', name: 'Servicio Público', description: 'Atiende trámites externos de su competencia', type: 'AREA', parent: 'GERENCIA_MUNICIPAL' },
  { code: 'SEGURIDAD_CIUDADANA', name: 'Seguridad Ciudadana', description: 'Subárea de Servicio Público; atiende trámites externos de su competencia', type: 'SUBAREA', parent: 'SERVICIO_PUBLICO' },
  { code: 'SISTEMAS', name: 'Administración técnica del sistema', description: 'Usuarios, roles, catálogo y auditoría', type: 'AREA' },
];

const PERMISSIONS = [
  // Administración técnica
  ['users.read', 'Consultar usuarios'],
  ['users.write', 'Crear, editar y desactivar usuarios'],
  ['roles.read', 'Consultar roles y permisos'],
  ['areas.read', 'Consultar áreas'],
  ['areas.write', 'Administrar áreas y asignaciones usuario-área'],
  ['catalog.read', 'Consultar el catálogo de trámites'],
  ['catalog.write', 'Crear, editar, activar y desactivar trámites'],
  ['audit.read', 'Consultar la auditoría'],
  ['settings.manage', 'Gestionar configuración y parámetros operativos'],
  // Mesa de Partes / expedientes
  ['records.create', 'Registrar expedientes (Mesa de Partes)'],
  ['records.read.all', 'Consultar todos los expedientes (Mesa de Partes)'],
  ['records.read.area', 'Consultar expedientes de las áreas asignadas'],
  ['records.supervise', 'Supervisar expedientes (solo lectura, sin documentos sensibles)'],
  ['records.classify', 'Clasificar expedientes'],
  ['records.derive', 'Derivar expedientes entre áreas'],
  ['records.attend', 'Registrar actuaciones y cambiar estado en el área'],
  ['records.close', 'Cerrar expedientes'],
  ['assignments.manage', 'Asignar expedientes a personal del área'],
  ['receipts.print', 'Emitir comprobantes de recepción'],
  ['documents.upload', 'Adjuntar documentos a expedientes'],
  ['documents.download', 'Descargar documentos de expedientes accesibles'],
  ['payments.validate', 'Validar pagos de trámites externos (solo Tesorería)'],
  // Módulo de incidencias (Seguridad Ciudadana, limitado al área asignada)
  ['modules.area.read', 'Consultar registros del módulo de su área'],
  ['modules.area.write', 'Registrar y actualizar datos del módulo de su área'],
  // Reportes
  ['reports.area', 'Ver reportes de las áreas asignadas'],
  ['reports.global', 'Ver reportes generales autorizados'],
];

// La administración técnica NO recibe permisos sobre expedientes: no accede a su contenido por defecto.
const ROLES = [
  {
    code: 'ADMIN-TI',
    name: 'Administrador técnico',
    description: 'Gestiona usuarios, roles, áreas y auditoría',
    permissions: [
      'users.read', 'users.write', 'roles.read', 'areas.read', 'areas.write',
      'catalog.read', 'audit.read', 'settings.manage',
    ],
  },
  {
    code: 'MESA_PARTES',
    name: 'Personal de Mesa de Partes',
    description: 'Registra y deriva expedientes; emite comprobantes',
    permissions: [
      'catalog.read', 'areas.read', 'records.create',
      'records.read.all', 'records.classify', 'records.derive', 'receipts.print',
      'documents.upload', 'documents.download', 'reports.area',
    ],
  },
  {
    code: 'OPERADOR',
    name: 'Operador de área',
    description: 'Crea y gestiona los trámites de su área; ve, recibe, atiende, observa, deriva y cierra sus expedientes; gestiona incidencias (Seguridad Ciudadana)',
    permissions: [
      'catalog.read', 'catalog.write', 'areas.read', 'records.read.area', 'records.derive', 'records.attend',
      'records.close', 'assignments.manage', 'documents.download',
      'modules.area.read', 'modules.area.write', 'reports.area',
    ],
  },
  {
    code: 'ADMINISTRATIVO',
    name: 'Administrativo de Tesorería',
    description: 'Valida pagos de trámites externos y consulta el historial de ingresos automáticos; no resuelve ni cierra expedientes',
    permissions: [
      'catalog.read', 'areas.read', 'records.read.area', 'documents.download',
      'payments.validate', 'reports.area',
    ],
  },
];

module.exports = { AREAS, PERMISSIONS, ROLES };
