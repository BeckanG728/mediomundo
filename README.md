# Sistema de gestión municipal

Aplicación web para seguimiento de tramites de una municipalidad: registro y seguimiento de
expedientes, trámites, derivaciones entre áreas, documentos adjuntos, validación de
pagos, usuarios y reportes.

Es un **proyecto académico de laboratorio**: los catálogos, roles y datos de ejemplo
son ficticios y no representan datos oficiales.

El sistema se levantara como un servicio de un proyecto de administración de servicios de red,
por lo que se plantea su despliegue en un equipo con ubuntu server, permitiendo que maquinas cliente
dentro de la misma red puedan acceder e interactuar con el sistema web.

## Arquitectura básica

```
Navegador
   │  http://www.example.com
   ▼
Servidor web / proxy inverso
   ├─ /            → archivos estáticos de frontend/www
   └─ /api/        → API Node (puerto 3000)
                         │
                         ▼
                      MariaDB
```

- **Frontend:** una sola página por área, en HTML, CSS y JavaScript sin framework.
- **API:** servicio Node/Express que expone REST bajo `/api`, con sesiones en
  base de datos, CSRF y permisos por rol y área.
- **Datos:** MariaDB con migraciones SQL versionadas. Los archivos adjuntos se
  guardan fuera de la raíz web y se sirven mediante endpoints protegidos.

Para el detalle, ver [arquitectura y comunicación](docs/arquitectura.md) y
[funcionamiento](docs/funcionamiento.md).

## Requisitos

- Node.js **>= 20** y npm.
- MariaDB (o MySQL) accesible desde el backend.
- Un servidor estático o proxy inverso para el frontend (por ejemplo Nginx).

## Cómo levantar el proyecto

```bash
cd backend
cp .env.example .env
# Editar .env: DB_USER, DB_NAME, DB_PASSWORD y CORS_ORIGINS como mínimo
npm install
npm run migrate
npm run seed
npm start
```

Comprobación rápida: `curl http://localhost:3000/api/health` debe responder
`{"status":"ok","database":"up"}`.

El frontend se sirve desde `frontend/www` con cualquier servidor estático. La
URL de la API se define en `frontend/www/config.js`: déjala vacía si el servidor
hace proxy de `/api` hacia el puerto 3000 (mismo origen), o indica
`http://<host>:3000` si se accede directamente al backend.

Para un servidor real, ver [despliegue en Ubuntu Server](docs/despliegue.md).
El detalle técnico (tecnologías y organización de archivos) está en
[arquitectura](docs/arquitectura.md).

## Comandos habituales

| Comando | Uso |
| --- | --- |
| `npm start` | Iniciar la API |
| `npm test` | Ejecutar la suite de pruebas (`node --test`) |
| `npm run migrate` / `npm run migrate:status` | Aplicar / consultar migraciones |
| `npm run seed` | Crear datos de referencia y el administrador inicial |
| `npm run seed:demo` / `npm run clean:users` | Solo laboratorio: datos de prueba / limpieza |

Todos se ejecutan dentro de `backend/`.

## Puntos relevantes

- `DB_USER` y `DB_NAME` son obligatorias; si faltan o son inválidas, el backend
  no arranca. El resto de variables y sus rangos están en `backend/.env.example`.
- `CORS_ORIGINS` debe listar explícitamente los orígenes permitidos (sin
  comodines), y `COOKIE_SECURE` debe ser `false` mientras el sitio use HTTP.
- El usuario creado por `npm run seed` debe cambiar su contraseña en el primer
  acceso. Después, retira `SEED_ADMIN_PASSWORD` del `.env`.
- `.env`, `node_modules/`, `logs/`, `adjuntos/` y `task/` no se versionan.
- En producción, Nginx sirve el frontend y redirige `/api` a Node en
  `127.0.0.1:3000`; MariaDB y Node no se exponen a la red. Ver
  [servidores y servicios](docs/servidores.md),
  [arquitectura](docs/arquitectura.md) y
  [despliegue](docs/despliegue.md).

## Documentación

- [Arquitectura, comunicación, tecnologías y estructura](docs/arquitectura.md)
- [Funcionamiento del sistema](docs/funcionamiento.md)
- [Servidores y servicios](docs/servidores.md)
- [Despliegue en Ubuntu Server + Nginx](docs/despliegue.md)
