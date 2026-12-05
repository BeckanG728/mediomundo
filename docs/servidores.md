# Servidores y servicios

Inventario del entorno de referencia. Los pasos para instalarlo están en [despliegue](despliegue.md); el diseño de la aplicación, en [arquitectura](arquitectura.md).

## Servidores

El proyecto principal cuenta con dos servidores: **Windows Server**
(`192.168.1.15`), que presta el servicio DNS, y **Ubuntu Server** (`muni-app`,
`192.168.1.20`), donde se despliega este sistema.

| Servidor | Función | Datos |
| --- | --- | --- |
| `muni-app` | Aplica el sistema completo | Servidor físico Ubuntu Server 26.04.1 LTS conectado a la LAN, IP `192.168.1.20`, Node 22.x, HTTP en LAN |
| Windows Server (DNS) | Resolución del nombre público | IP `192.168.1.15`, zona `example.com`, registro A `www` → `192.168.1.20` |
| Cliente | Acceso de los usuarios | Navegador en `http://www.example.com` |


## Servicios en `muni-app`

| Servicio | Unidad / proceso | Escucha | Función |
| --- | --- | --- | --- |
| Nginx | `nginx.service` | `0.0.0.0:80` | Sirve `frontend/www` y redirige `/api/` a Node |
| API municipal | `municipal.service` → `node src/server.js` | `127.0.0.1:3000` | Backend Express |
| MariaDB | `mariadb.service` | `127.0.0.1:3306` | Base de datos `municipal` |
| SSH | `ssh.service` | `22/tcp` | Administración remota |
| UFW | `ufw` | — | Permite SSH y 80; bloquea 3000 y 3306 desde la red |

El servicio `municipal` se define en `/etc/systemd/system/municipal.service`:
corre como `municipal`, con `WorkingDirectory=/opt/municipal/app/backend`,
`EnvironmentFile=/opt/municipal/app/backend/.env` y `Restart=on-failure`.
`NoNewPrivileges`, `ProtectSystem=full` y `ReadWritePaths` limitan su escritura a
adjuntos y logs. Cualquier cambio en `.env` exige reiniciarlo.

Nginx y la API comparten el mismo origen (`www.example.com`). Nginx reenvía
`Host` y `X-Forwarded-For`; por eso el backend usa `TRUST_PROXY=true`. No hay
TLS: `COOKIE_SECURE=false` y helmet no emite HSTS. La IP del servidor debe ser
fija porque el registro DNS apunta a ella.

## Rutas del servidor

| Qué | Ruta |
| --- | --- |
| Repositorio (raíz) | `/opt/municipal/app` |
| Backend / frontend | `/opt/municipal/app/backend`, `/opt/municipal/app/frontend/www` |
| Entorno | `/opt/municipal/app/backend/.env` (modo `600`, dueño `municipal`) |
| Adjuntos / logs | `/var/lib/municipal/adjuntos`, `/var/log/municipal` |
| Unidad systemd | `/etc/systemd/system/municipal.service` |
| Sitio Nginx | `/etc/nginx/sites-available/municipal` |

El `.git` queda en la raíz del clon, fuera de la raíz web de Nginx. Los adjuntos
se organizan en subcarpetas por área y solo se sirven por el endpoint protegido
del backend. Ni `.env`, adjuntos ni logs se versionan.

## Estado esperado

```bash
systemctl is-active mariadb municipal nginx    # active × 3
curl -s http://127.0.0.1/api/health             # {"status":"ok","database":"up"}
sudo ss -tlnp | grep -E ':(80|3000|3306)\b'     # 80 público; 3000 y 3306 solo en 127.0.0.1
```

Para diagnóstico y respaldo, ver las secciones de operación y verificación de
[despliegue](despliegue.md).
