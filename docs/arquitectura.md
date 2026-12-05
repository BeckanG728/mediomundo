# Arquitectura y diseño técnico

Esta guía cubre el diseño del sistema, la comunicación entre componentes, las
tecnologías y la organización de archivos. El comportamiento funcional está en
[funcionamiento](funcionamiento.md), el inventario del entorno en
[servidores y servicios](servidores.md) y la instalación en
[despliegue](despliegue.md).

## Vista general

El sistema tiene tres componentes desplegados en el mismo servidor:

```
Cliente (navegador)
      │  http://www.example.com
      ▼
┌───────────────────────── Servidor ─────────────────────────┐
│  Nginx :80                                                  │
│   ├─ /        → frontend/www (HTML, CSS, JS estáticos)       │
│   └─ /api/    → proxy a Node 127.0.0.1:3000                │
│                                                             │
│  Node (API)  ──►  MariaDB 127.0.0.1:3306 (BD municipal)     │
│       │                                                     │
│       └─► adjuntos (por área) y logs (fuera del repo)        │
└─────────────────────────────────────────────────────────────┘
```

Frontend y API comparten origen: el navegador llama siempre a `/api` del sitio.
La IP del cliente llega al backend mediante `X-Forwarded-For` (`TRUST_PROXY=true`).

## Capas del backend

| Capa | Ubicación | Responsabilidad |
| --- | --- | --- |
| Entrada | `src/server.js`, `src/app.js` | Arranque, cierre graceful, middlewares globales |
| Configuración | `src/config/index.js` | Lectura y validación de variables de entorno |
| Datos | `src/database/pool.js`, `src/database/migrate.js`, `migrations/` | Pool de conexiones y migraciones versionadas |
| Seguridad | `src/middlewares/` | Carga de sesión, permisos, CSRF, origen, errores, validación |
| Dominio | `src/modules/` | Rutas, esquemas y servicios por funcionalidad |
| Utilidades | `src/utils/` | Auditoría, cookies, archivos, logger, paginación, errores |

### Proceso de una petición

`requestLogger` → `helmet` (sin HSTS, la red es HTTP) → `cors` → `originCheck`
→ `loadAuth` → `csrfProtection` → router de `/api` → `notFoundHandler` →
`errorHandler`. Los errores inesperados se registran en el servidor y se devuelven
sin filtrar detalles.

## Modelo de datos (resumen)

Las migraciones `001` a `004` crean y ajustan las tablas. Se agrupan en:

- **Identidad y control de acceso:** `users`, `roles`, `permissions`,
  `role_permissions`, `user_areas`, `areas`, `sessions`, `audit_log`.
- **Expedientes:** `records`, `record_number_seq`, `record_status_history`,
  `derivations`, `documents`, `record_observations`, `record_payment_validations`,
  `applicants`.
- **Catálogo:** `procedure_catalog`, `procedure_code_seq`.
- **Módulos por área:** `security_incidents`, `security_incident_history`,
  `treasury_operations`.
- **Tablas eliminadas en la migración 003:** módulos que no quedaron en
  operación (`rent_records`, `technical_activities`, comunales, alcaldía, etc.).

Los códigos de expediente y de módulo se generan con secuencias compartidas
(`PREFIJO-0001`, `ARCH-0001`, ...).

## Almacenamiento fuera de la base de datos

- **Adjuntos:** `DOCUMENT_STORAGE_DIR` (por defecto `backend/adjuntos`), con una
  subcarpeta por área. Se sirven solo por el endpoint protegido
  `/api/records/:number/documents/:documentId/view`.
- **Logs:** `LOG_DIR` (por defecto `backend/logs`), con archivos
  `app-AAAA-MM-DD.log`. Ni los adjuntos ni los logs se versionan.

## Comunicación entre componentes

### Navegador → frontend → API

El frontend es estático y no tiene framework: cada página incluye
`config.js`, `api.js`, `auth.js` y `ui.js` (además de un `app.js` por área) con
etiquetas `<script>`. El módulo `api.js` expone `window.MunicipalAPI` y construye
las URLs como `BASE + '/api' + ruta`.

`config.js` define dos valores:

| Variable | Uso |
| --- | --- |
| `window.MUNICIPAL_API_BASE` | URL base del backend. Vacía = mismo origen (`/api`), con proxy inverso. |
| `window.MUNICIPAL_PRINCIPAL_URL` | Portal al que vuelve el usuario desde cualquier área. |

Con Nginx haciendo proxy de `/api`, `MUNICIPAL_API_BASE` debe quedar vacío. Si
se apunta directamente al puerto 3000, el backend debe recibir ese origen en
`CORS_ORIGINS`.

### Sesión, CORS y CSRF

- `credentials: 'include'` en `fetch`: la cookie de sesión viaja en cada
  petición. Es `HttpOnly`, por lo que JavaScript no puede leerla.
- `cors` solo responde con cabeceras a los orígenes listados en `CORS_ORIGINS`
  (separados por coma, sin comodines). Se permiten los métodos
  `GET, POST, PUT, PATCH, DELETE` y las cabeceras `Content-Type` y
  `X-CSRF-Token`.
- `originCheck` rechaza (`ORIGIN_NOT_ALLOWED`) las peticiones que cambian estado
  y traen un `Origin` no autorizado, incluido el login.
- `login` y `/auth/me` devuelven `csrfToken`. `api.js` lo guarda en
  `sessionStorage` (`municipal_csrf`) y lo envía como `X-CSRF-Token` en las
  peticiones `POST`/`PATCH`. El backend lo compara con el token de la sesión
  usando `crypto.timingSafeEqual` (`CSRF_INVALID` si no coincide).

### API → base de datos

`src/database/pool.js` mantiene un pool de conexiones `mariadb` de tamaño
`DB_POOL_LIMIT`. Los servicios usan consultas parametrizadas y transacciones
cuando una operación abarca varias tablas (por ejemplo, crear un expediente con
su correlativo). Las migraciones se ejecutan aparte con `npm run migrate`.

### Formatos de respuesta

- Éxito: JSON con los datos de la operación. Las listas usan
  `{ items, page, pageSize, total }` (`page` desde 1, `pageSize` hasta 100).
- Error: `{ "error": { "code": "...", "message": "...", "details"?: {...} } }`;
  los errores inesperados se devuelven como `INTERNAL_ERROR`.

Códigos habituales: `UNAUTHENTICATED`, `FORBIDDEN`, `ORIGIN_NOT_ALLOWED`,
`CSRF_INVALID`, `PASSWORD_CHANGE_REQUIRED`, `INVALID_JSON`,
`PAYLOAD_TOO_LARGE`, `FILE_TOO_LARGE`, `NOT_FOUND`, `INTERNAL_ERROR`.

### Principales rutas

| Ruta | Métodos | Descripción |
| --- | --- | --- |
| `/api/health` | GET | Sanidad del servicio y de la base de datos |
| `/api/auth/login`, `/logout`, `/me`, `/password` | POST/GET | Autenticación y sesión |
| `/api/records` | GET, POST | Listar y crear expedientes |
| `/api/records/payment-queue` | GET | Cola de pagos pendientes |
| `/api/records/:number` | GET, PATCH | Detalle y actualización |
| `/api/records/:number/history` | GET | Historial de estados |
| `/api/records/:number/observations` | GET, POST | Observaciones |
| `/api/records/:number/derivations` | GET, POST | Derivaciones |
| `/api/records/:number/reception`, `/rejection` | POST | Recepción y rechazo |
| `/api/records/:number/documents` | GET, POST | Listar y subir adjuntos |
| `/api/records/:number/documents/:id/view` | GET | Ver un adjunto (protegido) |
| `/api/records/:number/receipt` | GET | Constancia de recepción |
| `/api/records/:number/payment-validations` | GET, POST | Validación de pagos |
| `/api/procedures` | GET, POST, PATCH | Catálogo de trámites |
| `/api/users`, `/api/roles`, `/api/areas` | GET, POST, PATCH, PUT | Administración |
| `/api/incidents`, `/api/treasury`, `/api/reports`, `/api/audit` | GET, POST, PATCH | Módulos, reportes y auditoría |

### Subida de archivos

La carga usa `multipart/form-data` (`FormData` del navegador; el backend usa
`multer`). El límite es `DOCUMENT_MAX_MB` (1–50 MB, por defecto 10). El servidor
web debe admitir un cuerpo algo mayor por el overhead del multipart. Formatos
aceptados: `pdf`, `jpg`, `jpeg`, `png`, `webp`, `docx`, `xlsx`, `txt`. Los
archivos se guardan por área fuera de la raíz web.

## Tecnologías utilizadas

| Tecnología | Uso | Versión declarada |
| --- | --- | --- |
| Node.js | Entorno de ejecución | `>= 20` (`engines`) |
| Express | Servidor HTTP y enrutamiento | `^4.21.2` |
| MariaDB | Base de datos relacional | driver `mariadb` `^3.5.4` |
| Zod | Validación de cuerpo, parámetros y consultas | `^3.23.8` |
| bcryptjs | Hash de contraseñas | `^2.4.3` |
| helmet | Cabeceras de seguridad (HSTS desactivado: red HTTP) | `^8.0.0` |
| cors | Control de orígenes | `^2.8.5` |
| multer | Recepción de archivos adjuntos | `^2.4.0` |
| dotenv | Lectura de `.env` | `^16.4.5` |

Las versiones son los rangos declarados en `backend/package.json`; las
efectivamente instaladas se fijan en `package-lock.json`.

El frontend usa HTML5, CSS y JavaScript (ES6+) sin framework ni bundler, con
`fetch` para las llamadas a la API y `sessionStorage` para el token CSRF. Las
pruebas usan `node --test` con ejecución secuencial (`--test-concurrency=1`)
porque comparten base de datos. Nginx sirve el frontend y hace de proxy de
`/api`; systemd ejecuta la API como servicio `municipal`; MariaDB queda en local.

## Organización de archivos

```
municipalidad/
├─ README.md                  Descripción general y arranque
├─ .gitignore                 Archivos que no se versionan
├─ docs/                      Documentación detallada
│  ├─ arquitectura.md         Diseño, comunicación, tecnologías y estructura
│  ├─ despliegue.md           Instalación paso a paso
│  ├─ funcionamiento.md       Roles, sesiones y ciclo de expedientes
│  └─ servidores.md           Inventario de servidores y servicios
├─ backend/
│  ├─ .env.example            Plantilla de configuración (copiar a .env)
│  ├─ package.json            Dependencias y scripts npm
│  ├─ package-lock.json       Versiones exactas instaladas
│  ├─ migrations/             SQL versionado (001 a 004)
│  ├─ seeds/                  Datos de referencia, demo y administrador
│  ├─ scripts/                Utilidades de mantenimiento
│  ├─ tests/                  Pruebas y helpers de base de datos/entorno
│  ├─ adjuntos/               Archivos subidos (ignorado por git)
│  ├─ logs/                   Logs diarios (ignorado por git)
│  └─ src/
│     ├─ server.js            Punto de entrada y apagado graceful
│     ├─ app.js               Middlewares globales y montaje de /api
│     ├─ config/              Variables de entorno validadas
│     ├─ database/            Pool de conexiones y ejecutor de migraciones
│     ├─ middlewares/         Autenticación, permisos, CSRF, validación, errores
│     ├─ routes/              Health y agregador de routers
│     ├─ modules/             Funcionalidades por dominio
│     │  ├─ auth/, users/, roles/, areas/, audit/
│     │  ├─ procedures/, records/, reports/
│     │  ├─ security/, treasury/, applicants/
│     │  └─ area-modules.js   Matriz rol-área y códigos de módulo
│     └─ utils/               Auditoría, cookies, archivos, logger, paginación
└─ frontend/www/
   ├─ index.html, login.html  Portal y acceso
   ├─ config.js               URL base de la API y del portal
   ├─ api.js                  Cliente HTTP (window.MunicipalAPI)
   ├─ auth.js, ui.js          Sesión en el navegador y componentes visuales
   ├─ catalog-admin.js        Administración del catálogo
   ├─ record-detail.js        Detalle de expedientes
   ├─ styles.css              Estilos compartidos
   └─ <area>/                 Una página por área: index.html + app.js
```

Convenciones:

- Cada módulo del backend agrupa `routes.js`, `service.js` y `schemas.js` cuando
  necesita lógica o validación propia; los módulos pequeños solo exponen rutas.
- Las rutas se montan en `src/routes/index.js` bajo `/api`; los esquemas Zod se
  usan en los middlewares `validate` antes de los servicios.
- Las migraciones se numeran con prefijo (`001_`, `002_`, ...) y se aplican en
  orden. No se editan las ya aplicadas: se añade una nueva.
- `scripts/migrar-almacen.js` es una utilidad **puntual** (mover archivos del
  almacén antiguo al actual, verificando SHA-256). No tiene script npm y no se
  usa en el arranque normal.
- Los directorios `task/`, `backend/adjuntos/` y `backend/logs/` son de trabajo
  local: no se suben a GitHub.
