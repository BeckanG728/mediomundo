# Despliegue en Ubuntu Server + Nginx

El entorno de referencia (servidores, servicios, puertos y rutas) está
resumido en [servidores](servidores.md). Esta guía cubre solo los pasos de
instalación.

Valores a definir antes de empezar: `CLAVE_BD_FUERTE` (contraseña de MariaDB),
`CLAVE_ADMIN_12_O_MAS` (administrador inicial), `URL_REPO` (URL HTTPS, repo
público) y `RAMA`.

Evita `#`, `$`, `"`, `'`, `\` y espacios en las contraseñas: rompen la lectura
del `.env` y del `EnvironmentFile` de systemd.

## 1. Preparación del servidor

El equipo físico debe estar conectado a la LAN (cable, switch y NIC activa) y
tener IP fija porque el DNS apunta a ella: resérvala en el DHCP o configúrala
con Netplan.

```bash
sudo timedatectl set-timezone America/Lima
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx mariadb-server curl ufw openssh-server git nodejs npm
sudo systemctl enable --now ssh

sudo useradd -r -m -d /opt/municipal -s /usr/sbin/nologin municipal
sudo mkdir -p /var/lib/municipal/adjuntos /var/log/municipal
cd /var/lib/municipal/adjuntos
sudo mkdir -p --- #Directorios por área segun organigrama
sudo chown -R municipal:municipal /var/lib/municipal /var/log/municipal

sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw enable
```

El puerto `3000` no se abre: Node solo recibe tráfico de Nginx en `127.0.0.1`.

## 2. MariaDB

```bash
sudo mysql_secure_installation   # quitar anónimos, denegar root remoto, recargar privilegios
sudo mysql
```

```sql
CREATE DATABASE municipal CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'municipal_app'@'localhost' IDENTIFIED BY 'CLAVE_BD_FUERTE';
GRANT ALL PRIVILEGES ON municipal.* TO 'municipal_app'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```

El usuario necesita DDL para las migraciones. Comprobación:
`mariadb -u municipal_app -p -e "SELECT DATABASE(), VERSION();" municipal`.

## 3. Obtener el código

El repositorio es público: clona por HTTPS e instala dependencias con el
usuario de servicio.

```bash
sudo -u municipal git clone --branch RAMA URL_REPO /opt/municipal/app
sudo chmod o+x /opt/municipal
cd /opt/municipal/app/backend
sudo -u municipal npm ci --omit=dev
```

Ejecuta `git` siempre como `municipal` (evita `detected dubious ownership`). No
edites código en el servidor: los cambios llegan con `git pull`. `.git` queda
fuera de la raíz web.

## 4. Configuración

`/opt/municipal/app/backend/.env` (valores de referencia; la lista completa está
en `backend/.env.example`):

```ini
NODE_ENV=production
PORT=3000
TRUST_PROXY=true
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=municipal_app
DB_PASSWORD=CLAVE_BD_FUERTE
DB_NAME=municipal
DB_POOL_LIMIT=10
CORS_ORIGINS=http://www.example.com
COOKIE_DOMAIN=.example.com
COOKIE_SECURE=false
BCRYPT_COST=12
DOCUMENT_MAX_MB=10
DOCUMENT_STORAGE_DIR=/var/lib/municipal/adjuntos
LOG_DIR=/var/log/municipal
SEED_ADMIN_USERNAME=admin
SEED_ADMIN_PASSWORD=CLAVE_ADMIN_12_O_MAS
```

```bash
sudo chmod 600 /opt/municipal/app/backend/.env
sudo chown municipal:municipal /opt/municipal/app/backend/.env
```

Reglas que deben cumplirse (si no, el login falla):

- `CORS_ORIGINS` exactamente `http://www.example.com`, sin barra final ni comodines.
- Entrar siempre por el nombre de dominio, nunca por la IP.
- `COOKIE_SECURE=false` mientras no haya HTTPS.
- `TRUST_PROXY=true` para que la auditoría registre la IP real del cliente.

En `/opt/municipal/app/frontend/www/config.js` deja la API en el mismo origen:

```js
window.MUNICIPAL_API_BASE = '';
window.MUNICIPAL_PRINCIPAL_URL = 'http://www.example.com';
```

Para que `git pull` no pise este cambio local:

```bash
sudo -u municipal git -C /opt/municipal/app update-index --skip-worktree frontend/www/config.js
```

Si GitHub cambia `config.js`, el `pull` avisará: quita la marca
(`--no-skip-worktree`), actualiza, vuelve a aplicar los valores y vuelve a marcar.

## 5. Migraciones y administrador

```bash
cd /opt/municipal/app/backend
sudo -u municipal npm run migrate
sudo -u municipal npm run migrate:status
sudo -u municipal npm run seed
sudo -u municipal sed -i '/^SEED_ADMIN_PASSWORD=/d' /opt/municipal/app/backend/.env
```

`migrate:status` debe mostrar aplicadas de `001` a `004`. No ejecutar
`seed:demo` ni `clean:users` en producción.

## 6. Servicio systemd

`/etc/systemd/system/municipal.service`:

```ini
[Unit]
Description=API municipal (Node)
After=network.target mariadb.service
Wants=mariadb.service

[Service]
Type=simple
User=municipal
Group=municipal
WorkingDirectory=/opt/municipal/app/backend
EnvironmentFile=/opt/municipal/app/backend/.env
ExecStart=/usr/bin/node src/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=/var/lib/municipal /var/log/municipal

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now municipal
curl http://127.0.0.1:3000/api/health   # {"status":"ok","database":"up"}
```

`WorkingDirectory` es necesario para `dotenv` y las rutas relativas;
`ReadWritePaths` limita la escritura a adjuntos y logs.

## 7. Nginx

`/etc/nginx/sites-available/municipal`:

```nginx
server {
    listen 80;
    server_name www.example.com;
    root /opt/municipal/app/frontend/www;
    index index.html;
    client_max_body_size 12m;   # DOCUMENT_MAX_MB + margen del multipart

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ =404;
    }
}
```

Si subes `DOCUMENT_MAX_MB`, sube `client_max_body_size` en la misma medida.

```bash
sudo ln -s /etc/nginx/sites-available/municipal /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo chmod o+x /opt /opt/municipal /opt/municipal/app
sudo chmod -R o+rX /opt/municipal/app/frontend
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
```

Sin los `chmod`, Nginx (`www-data`) devuelve **403 Forbidden**. El `.env`
(modo `600`, dueño `municipal`) sigue siendo inaccesible para `www-data`.

## 8. DNS

En el servidor DNS de Windows (`192.168.1.15`), zona `example.com`, registro A
`www` → `192.168.1.20` (PowerShell):

```powershell
Add-DnsServerResourceRecordA -Name "www" -ZoneName "example.com" -IPv4Address "192.168.1.20"
```

Si ya existe, clónalo y cambia su `IPv4Address` con
`Set-DnsServerResourceRecord`. Comprueba con `nslookup www.example.com`. Como
alternativa temporal, agrega la entrada al `hosts` del cliente.

## 9. Verificación

```bash
systemctl is-active mariadb municipal nginx
curl -s http://127.0.0.1:3000/api/health
curl -s http://127.0.0.1/api/health
curl -sI -H "Host: www.example.com" http://127.0.0.1/ | head -1
sudo ss -tlnp | grep -E ':(80|3000|3306)\b'
```

`3000` y `3306` deben escuchar solo en `127.0.0.1`; `80`, en `0.0.0.0`. Desde un
cliente: resolver el nombre, cargar el portal, iniciar sesión con `admin`
(cambiar la clave en el primer acceso), abrir un área y subir un adjunto de
prueba; el archivo debe aparecer en `/var/lib/municipal/adjuntos/<AREA>/`.

## 10. Operación

```bash
sudo systemctl restart municipal          # tras cambiar .env
sudo systemctl reload nginx
```

Actualización (tras `git push` desde el PC):

```bash
sudo -u municipal git -C /opt/municipal/app fetch origin
sudo -u municipal git -C /opt/municipal/app log --oneline HEAD..origin/RAMA
sudo systemctl stop municipal
sudo -u municipal git -C /opt/municipal/app pull --ff-only origin RAMA
cd /opt/municipal/app/backend
sudo -u municipal npm ci --omit=dev
sudo -u municipal npm run migrate
sudo systemctl start municipal
```

Respalda base de datos **y** adjuntos juntos:

```bash
sudo mysqldump --single-transaction municipal > /tmp/municipal-$(date +%F).sql
sudo tar -czf /tmp/adjuntos-$(date +%F).tar.gz -C /var/lib/municipal adjuntos
```

## 11. Diagnóstico rápido

| Síntoma | Revisar |
| --- | --- |
| El servicio no arranca | `journalctl -u municipal -n 50 --no-pager` (variables obligatorias) |
| `EADDRINUSE` | `sudo ss -tlnp \| grep 3000` |
| 502 Bad Gateway | `systemctl status municipal` |
| 403 Forbidden | Los `chmod` de la sección 7 |
| 404 en un área | Que exista `frontend/www/<area>/index.html` |
| `ORIGIN_NOT_ALLOWED` | `CORS_ORIGINS` y entrar por el dominio, no por la IP |
| La sesión se cierra al iniciar | `COOKIE_SECURE=false` y dominio de la cookie |
| `database: down` | `DB_*` y `systemctl status mariadb` |
| Error 413 al subir | `client_max_body_size` y `DOCUMENT_MAX_MB` |
| No resuelve / no conecta | Registro A, cable/NIC y `sudo ufw status` |
| Fallo de `git pull` | Usuario `municipal` y marca `skip-worktree` de `config.js` |

## 12. Seguridad

- Todo va por HTTP: aceptable solo en una LAN controlada. Con HTTPS, cambiar
  `COOKIE_SECURE=true`, `CORS_ORIGINS` y `MUNICIPAL_PRINCIPAL_URL` a `https://`,
  y retirar `hsts: false` de `src/app.js`.
- MariaDB y Node escuchan solo en `127.0.0.1`; el `.env` es `600` y del usuario
  `municipal`.
- Cambiar la clave del administrador en el primer acceso y borrar
  `SEED_ADMIN_PASSWORD` del `.env`.
- Los adjuntos quedan fuera de la raíz web y solo se sirven por el endpoint
  protegido del backend.

Guía basada en el análisis del código; los comandos no se ejecutaron en el
servidor.
