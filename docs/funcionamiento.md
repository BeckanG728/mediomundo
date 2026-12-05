# Funcionamiento del sistema

## Usuarios, roles y áreas

Hay cuatro roles definidos en `backend/seeds/reference-data.js`:

| Rol | Función principal |
| --- | --- |
| `ADMIN-TI` | Usuarios, roles, áreas, catálogo y auditoría. Sin acceso al contenido de expedientes. |
| `MESA_PARTES` | Registra, clasifica y deriva expedientes; emite comprobantes. |
| `OPERADOR` | Gestiona los expedientes de su área, incidencias y reportes. |
| `ADMINISTRATIVO` | Valida pagos de trámites externos (Tesorería) y consulta reportes. |

Los permisos son códigos (`records.create`, `documents.download`,
`payments.validate`, ...) asignados a cada rol. Los middlewares `requireAuth` y
`requirePermission` los exigen en cada ruta.

Cada usuario pertenece a una o más áreas (`user_areas`). Existe una matriz
rol → áreas en `src/modules/area-modules.js`: si el rol no está en la matriz, la
operación se deniega (*fail-closed*). Algunas acciones, como validar pagos,
exigen además pertenencia al área correspondiente.

## Sesión y acceso

1. `POST /api/auth/login` valida credenciales con bcrypt (`BCRYPT_COST`) y
   devuelve un `csrfToken` junto con los datos del usuario.
2. La sesión se guarda en la tabla `sessions`; su identificador viaja en una
   cookie `HttpOnly` (`municipal_session`). En la BD se almacena el hash SHA-256
   del token.
3. Cada petición recupera usuario, rol, permisos y áreas desde la sesión.
4. La sesión expira por **inactividad** (`SESSION_IDLE_MINUTES`, deslizante) y
   por **tiempo absoluto** (`SESSION_ABSOLUTE_HOURS`). El cálculo lo hace MariaDB
   con `CURRENT_TIMESTAMP`, para no depender de la zona horaria de Node.
5. Tras varios intentos fallidos se bloquea el acceso temporalmente
   (`LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MINUTES`).
6. Si el usuario debe cambiar su contraseña (`must_change_password`), solo
   puede llamar a `/auth/me`, `/auth/password` y `/auth/logout`.

El portal (`frontend/www/index.html`) usa `/api/auth/me` para saber a qué áreas
tiene acceso y redirige automáticamente cuando solo hay una.

## Ciclo de un expediente

1. **Registro:** Mesa de Partes crea el expediente desde el catálogo de
   trámites; se asigna un número correlativo y se registra el solicitante.
2. **Clasificación y derivación:** se envía al área competente; las
   derivaciones quedan en `derivations` y en el historial.
3. **Recepción / rechazo:** el área destino acepta o rechaza el expediente.
4. **Atención:** el operador registra actuaciones y observaciones, y cambia el
   estado (`PENDIENTE`, `DERIVADO`, `EN_TRAMITE`, `OBSERVADO`, `ATENDIDO`,
   `NO_ATENDIDO`, `RECHAZADO`, `ARCHIVADO`, `ANULADO`).
5. **Pagos:** Tesorería valida los pagos de trámites externos
   (`payments.validate`); no resuelve ni cierra expedientes.
6. **Cierre:** el área responsable finaliza el trámite.
7. Durante todo el ciclo se pueden adjuntar documentos, consultar el historial,
   imprimir la constancia de recepción y generar reportes.

Cada cambio relevante se escribe en `audit_log` (ver `src/utils/audit.js`).

## Módulos por área

- **Incidencias (Seguridad Ciudadana):** registros propios del área con su
  historial; requiere pertenencia al área además del permiso.
- **Tesorería:** validaciones de pago y consulta de operaciones.
- **Reportes:** resumen de expedientes y de módulos, según los áreas del usuario
  o con alcance global si el rol lo permite.

## Datos iniciales

- `npm run seed`: datos de referencia (áreas, permisos, roles) y administrador
  técnico. La contraseña inicial debe cambiarse en el primer acceso.
- `npm run seed:demo` y `npm run clean:users`: utilidades de laboratorio para
  poblar y limpiar usuarios de prueba. No están pensadas para producción.
- `npm run migrate` aplica las migraciones en orden; `npm run migrate:status`
  permite comprobar cuáles están pendientes.

El catálogo de trámites, los roles y los datos de ejemplo son ficticios, creados
para el laboratorio académico.
