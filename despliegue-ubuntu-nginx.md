# Despliegue del sistema municipal en Ubuntu Server + Nginx

Guía de configuración base y de entorno del proyecto `proyecto_evidencia` (Municipalidad C.P. Medio Mundo).

## 1. Resumen del entorno

| Elemento | Valor |
|---|---|
| Servidor | `muni-app` (VM en VMware) |
| Sistema operativo | Ubuntu 26.04.1 LTS |
| IP del servidor | `192.168.78.129` |
| Usuario administrador | `bsg` (con `sudo`) |
| Nombre de acceso | `www.mediomundo.local` |
| DNS | Servidor Windows (zona `mediomundo.local`) |
| Node.js | 22.x (paquete de Ubuntu; el proyecto exige `>=20`) |
| Base de datos | MariaDB |
| Servidor web | Nginx (frontend estático + proxy inverso de `/api`) |
| Protocolo | HTTP (red local, sin TLS) |
| Origen del código | Repositorio de GitHub (`URL_REPO`, rama `RAMA`), clonado en el servidor con `git` |

### 1.1 Arquitectura

```
Cliente (navegador)
      │  http://www.mediomundo.local
      ▼
 ┌────────────────────────── muni-app (192.168.78.129) ──────────────────────────┐
 │  Nginx :80                                                                     │
 │   ├─ /        → archivos estáticos  /opt/municipal/app/frontend/www            │
 │   └─ /api/    → proxy a Node        127.0.0.1:3000                             │
 │                                                                                │
 │  Node (systemd: municipal.service)  ──►  MariaDB 127.0.0.1:3306 (BD municipal) │
 │                                                                                │
 │  Adjuntos: /var/lib/municipal/adjuntos     Logs: /var/log/municipal            │
 └────────────────────────────────────────────────────────────────────────────────┘
```

Frontend y API se sirven desde el mismo origen. Por eso `MUNICIPAL_API_BASE` queda vacío y no hace falta CORS entre dominios, aunque el backend sigue validando el origen.

El código no se copia desde Windows: se clona desde GitHub en `/opt/municipal/app` (se asume que `backend/` y `frontend/` están en la raíz del repositorio) y se actualiza con `git pull`. El `.env`, los adjuntos y los logs viven fuera del control de versiones.

### 1.2 Rutas del despliegue

| Qué | Ruta |
|---|---|
| Repositorio clonado (raíz) | `/opt/municipal/app` |
| Código backend | `/opt/municipal/app/backend` |
| Código frontend | `/opt/municipal/app/frontend/www` |
| Archivo de entorno | `/opt/municipal/app/backend/.env` |
| Adjuntos (privados) | `/var/lib/municipal/adjuntos` |
| Logs del backend | `/var/log/municipal` |
| Servicio systemd | `/etc/systemd/system/municipal.service` |
| Sitio Nginx | `/etc/nginx/sites-available/municipal` |

### 1.3 Valores que debes definir antes de empezar

| Marcador | Significado |
|---|---|
| `CLAVE_BD_FUERTE` | Contraseña del usuario `municipal_app` de MariaDB |
| `CLAVE_ADMIN_12_O_MAS` | Contraseña inicial del administrador del sistema (mínimo 8 caracteres, se recomiendan 12 o más) |
| `URL_REPO` | URL del repositorio de GitHub (`git@github.com:USUARIO/REPO.git` si es privado, `https://github.com/USUARIO/REPO.git` si es público) |
| `RAMA` | Rama que se despliega (por ejemplo `main`) |

Evita los caracteres `#`, `$`, `"`, `'`, `\` y espacios en estas contraseñas. Rompen la lectura del archivo `.env` o del `EnvironmentFile` de systemd.

---

## 2. Requisitos previos

### 2.1 Red de la máquina virtual (VMware)

El adaptador de red de la VM debe estar en **Bridged** o en una red que los clientes puedan alcanzar. Con **NAT** solo la PC anfitriona verá `192.168.78.129`.

Verificación desde el servidor:

```bash
ping -c 2 8.8.8.8
curl -sI https://registry.npmjs.org | head -1
curl -sI https://github.com | head -1
```

Se necesita internet para `apt`, `npm ci` y para clonar y actualizar desde GitHub (`github.com`; si usas SSH, también salida por el puerto 22).

### 2.2 IP fija

La IP debe ser estable porque el DNS apunta a ella. Reserva `192.168.78.129` en el DHCP, o configura una IP estática en Ubuntu (Netplan). Si la IP cambia, el sitio deja de resolverse.

### 2.3 Acceso por SSH

El servidor debe aceptar SSH para administrarlo de forma remota. Ya no se usa para copiar el proyecto: este se obtiene de GitHub (sección 5).

```bash
sudo apt install -y openssh-server
sudo systemctl enable --now ssh
```

### 2.4 Requisitos del repositorio de GitHub

Antes de clonar, confirma desde tu PC (en la carpeta del proyecto):

```powershell
git remote -v
git branch --show-current
git ls-files | Select-String -Pattern '(^|/)\.env$|adjuntos/|node_modules/|logs/'
```

- `git remote -v` da la `URL_REPO` y el segundo comando la `RAMA`.
- El tercer comando no debe devolver nada (salvo marcadores como `.gitkeep`). Si aparece un `.env`, adjuntos o logs, el repositorio contiene secretos o datos que no deben estar ahí: quítalos del control de versiones y cambia las contraseñas que hayan quedado expuestas, porque el historial los conserva.
- Solo se despliega lo que está en GitHub: sube tus cambios con `git push` a esa rama antes de clonar o actualizar.
- Se asume que `backend/` y `frontend/` están en la raíz del repositorio. Si la estructura es otra, cambian las rutas de las secciones 1.2, 6, 8 y 9.

---

## 3. Configuración base del sistema

### 3.1 Zona horaria y actualización

```bash
sudo timedatectl set-timezone America/Lima
timedatectl
sudo apt update && sudo apt upgrade -y
```

La zona horaria importa: el backend compara fechas de sesión entre Node y MariaDB, y ambos deben usar la misma hora local del servidor.

### 3.2 Paquetes

```bash
sudo apt install -y nginx mariadb-server curl ufw openssh-server git nodejs npm
```

Verifica las versiones:

```bash
node -v      # v22.x (mínimo exigido: v20)
npm -v
nginx -v
mariadb --version
git --version
```

### 3.3 Usuario de servicio y carpetas

El backend corre con un usuario sin shell ni contraseña, separado de `bsg`.

```bash
sudo useradd -r -m -d /opt/municipal -s /usr/sbin/nologin municipal

sudo mkdir -p /var/lib/municipal/adjuntos
sudo mkdir -p /var/log/municipal
```

No se crea `/opt/municipal/app`: lo crea `git clone` en la sección 5. Como `/opt/municipal` pertenece a `municipal`, el clon queda con el dueño correcto desde el inicio.

Carpetas de adjuntos por área (reflejan las del proyecto):

```bash
cd /var/lib/municipal/adjuntos
sudo mkdir -p ADMINISTRACION ALCALDIA DESARROLLO_HUMANO_PROGRAMAS_SOCIALES \
              DESARROLLO_URBANO_RURAL REGISTRO_CIVIL SECRETARIA SEGURIDAD_CIUDADANA

sudo chown -R municipal:municipal /var/lib/municipal /var/log/municipal
```

> No verifiqué si el código crea estas carpetas por sí solo al subir el primer documento. Crearlas de antemano evita el riesgo.

### 3.4 Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw enable
sudo ufw status verbose
```

El puerto `3000` **no** se abre: Node solo debe ser accesible desde Nginx por `127.0.0.1`.

---

## 4. Base de datos (MariaDB)

### 4.1 Aseguramiento inicial

```bash
sudo mysql_secure_installation
```

Respuestas recomendadas:

| Pregunta | Respuesta |
|---|---|
| Cambiar a autenticación `unix_socket` | `n` (root ya usa socket en Ubuntu) |
| Cambiar la contraseña de root | `n` o según tu política |
| Eliminar usuarios anónimos | `Y` |
| Denegar login remoto de root | `Y` |
| Eliminar la base de datos `test` | `Y` |
| Recargar privilegios | `Y` |

### 4.2 Base de datos y usuario de la aplicación

```bash
sudo mysql
```

```sql
CREATE DATABASE municipal CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'municipal_app'@'localhost' IDENTIFIED BY 'CLAVE_BD_FUERTE';
GRANT ALL PRIVILEGES ON municipal.* TO 'municipal_app'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```

El usuario necesita privilegios DDL porque las migraciones (`npm run migrate`) crean y modifican tablas. Solo tiene acceso a la base `municipal`.

### 4.3 Comprobación

```bash
mariadb -u municipal_app -p -e "SELECT DATABASE(), VERSION();" municipal
```

MariaDB escucha por defecto solo en `127.0.0.1`, lo cual es lo correcto aquí. No lo expongas a la red.

---

## 5. Obtención del proyecto desde GitHub

El proyecto se clona directamente en el servidor, en `/opt/municipal/app`, y siempre con el usuario `municipal`. No se empaqueta ni se copia desde Windows. El `.env`, los adjuntos y los logs no vienen del repositorio: se crean en el servidor.

### 5.1 Acceso al repositorio

**Repositorio público:** no requiere credenciales. Usa la URL HTTPS y pasa a 5.2.

**Repositorio privado:** usa una *deploy key* de solo lectura, propia de este servidor (no tu cuenta personal ni un token con permisos amplios). La clave se crea sin passphrase para que el servidor pueda actualizarse sin intervención; por eso debe ser de solo lectura.

```bash
sudo -u municipal mkdir -p /opt/municipal/.ssh
sudo -u municipal chmod 700 /opt/municipal/.ssh
sudo -u municipal ssh-keygen -t ed25519 -N "" -C "muni-app deploy" -f /opt/municipal/.ssh/id_deploy
sudo cat /opt/municipal/.ssh/id_deploy.pub
```

Copia la clave pública que muestra el último comando en GitHub: repositorio → Settings → Deploy keys → Add deploy key. **No marques** "Allow write access".

Indica a SSH que use esa clave para GitHub y prueba la conexión:

```bash
sudo -u municipal tee /opt/municipal/.ssh/config > /dev/null <<'EOF'
Host github.com
    IdentityFile /opt/municipal/.ssh/id_deploy
    IdentitiesOnly yes
EOF
sudo -u municipal chmod 600 /opt/municipal/.ssh/config
sudo -u municipal ssh -o StrictHostKeyChecking=accept-new -T git@github.com
```

Respuesta esperada: un saludo con el nombre del repositorio y el aviso de que GitHub no ofrece shell. Es normal. `accept-new` confía en la clave del servidor de GitHub en la primera conexión; si quieres verificarla, compara la huella guardada con la que GitHub publica en su documentación.

### 5.2 Clonar

```bash
sudo -u municipal git clone --branch RAMA URL_REPO /opt/municipal/app
sudo chmod o+x /opt/municipal
sudo ls /opt/municipal/app
```

`ls` debe mostrar `backend` y `frontend`. El `chmod` permite que tu usuario `bsg` entre a `/opt/municipal/app` (Ubuntu puede crear el home con permisos restrictivos); la carpeta `.ssh` conserva su modo `700`.

Reglas de trabajo con el clon:

- Ejecuta `git` siempre como `municipal` (`sudo -u municipal git ...`). Con otro usuario aparece `detected dubious ownership` o quedan archivos con dueño equivocado.
- No edites código en el servidor. Los cambios se hacen en tu PC, se suben con `git push` y se bajan con `git pull` (sección 13.2). Las únicas excepciones son el `.env` (no versionado) y `config.js` (sección 6.4).
- `.git` queda en `/opt/municipal/app`, fuera de la raíz web de Nginx (`frontend/www`), así que no se sirve al público.

### 5.3 Instalar dependencias del backend

```bash
cd /opt/municipal/app/backend
sudo -u municipal npm ci --omit=dev
```

`npm ci` usa el `package-lock.json` y reproduce exactamente las versiones del proyecto (ese archivo debe estar en el repositorio).

---

## 6. Configuración de entorno

### 6.1 Archivo `.env` del backend

```bash
sudo -u municipal nano /opt/municipal/app/backend/.env
```

```ini
# --- Servidor ---
NODE_ENV=production
PORT=3000
TRUST_PROXY=true

# --- MariaDB ---
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=municipal_app
DB_PASSWORD=CLAVE_BD_FUERTE
DB_NAME=municipal
DB_POOL_LIMIT=10

# --- Origen autorizado (debe coincidir EXACTO con la URL del navegador) ---
CORS_ORIGINS=http://www.mediomundo.local

# --- Cookie de sesión (HTTP en LAN) ---
COOKIE_DOMAIN=.mediomundo.local
COOKIE_SECURE=false

# --- Seguridad ---
BCRYPT_COST=12

# --- Documentos adjuntos ---
DOCUMENT_MAX_MB=10
DOCUMENT_STORAGE_DIR=/var/lib/municipal/adjuntos

# --- Logs ---
LOG_DIR=/var/log/municipal

# --- Solo para el primer "npm run seed" ---
SEED_ADMIN_USERNAME=admin
SEED_ADMIN_PASSWORD=CLAVE_ADMIN_12_O_MAS
```

Protege el archivo:

```bash
sudo chmod 600 /opt/municipal/app/backend/.env
sudo chown municipal:municipal /opt/municipal/app/backend/.env
```

### 6.2 Referencia de variables

Obtenida de `backend/src/config/index.js`. Si una variable obligatoria falta o tiene un valor inválido, el backend no arranca y deja el motivo en el log.

| Variable | Obligatoria | Por defecto | Rango / valores | Función |
|---|---|---|---|---|
| `NODE_ENV` | No | `development` | `production` | Modo de ejecución |
| `PORT` | No | `3000` | 0–65535 | Puerto de Node |
| `TRUST_PROXY` | No | desactivado | `true` / otro | Con `true`, `req.ip` usa `X-Forwarded-For` (IP real del cliente tras Nginx) |
| `DB_HOST` | No | `127.0.0.1` | — | Host de MariaDB |
| `DB_PORT` | No | `3306` | 1–65535 | Puerto de MariaDB |
| `DB_USER` | **Sí** | — | — | Usuario de la BD |
| `DB_PASSWORD` | No | vacío | — | Clave de la BD |
| `DB_NAME` | **Sí** | — | — | Nombre de la BD |
| `DB_POOL_LIMIT` | No | `10` | 1–100 | Conexiones máximas del pool |
| `CORS_ORIGINS` | No* | ninguno | URLs separadas por coma, sin comodines ni `/` final | Orígenes autorizados. Con valor vacío, los POST desde navegador pueden ser rechazados |
| `COOKIE_SECURE` | No | `true` en production | `true` / `false` | Con `true` la cookie solo viaja por HTTPS. Aquí debe ser `false` (HTTP) |
| `COOKIE_DOMAIN` | No | host de la API | p. ej. `.mediomundo.local` | Dominio de la cookie de sesión |
| `SESSION_IDLE_MINUTES` | No | `30` | 1–1440 | Cierre de sesión por inactividad |
| `SESSION_ABSOLUTE_HOURS` | No | `8` | 1–72 | Duración máxima absoluta de la sesión |
| `LOGIN_MAX_ATTEMPTS` | No | `5` | 1–20 | Intentos fallidos antes de bloquear |
| `LOGIN_LOCK_MINUTES` | No | `15` | 1–1440 | Duración del bloqueo de cuenta |
| `BCRYPT_COST` | No | `12` | 4–15 | Costo del hash de contraseñas |
| `DOCUMENT_MAX_MB` | No | `10` | 1–50 | Tamaño máximo por adjunto |
| `DOCUMENT_STORAGE_DIR` | No | `backend/adjuntos` | Ruta absoluta | Raíz de adjuntos |
| `LOG_DIR` | No | `backend/logs` | Ruta absoluta | Carpeta de logs |
| `SEED_ADMIN_USERNAME` | Solo seed | — | — | Usuario administrador inicial |
| `SEED_ADMIN_PASSWORD` | Solo seed | — | ≥ 8 caracteres | Clave inicial (debe cambiarse en el primer login) |

\* `CORS_ORIGINS` no es obligatoria para arrancar, pero sin ella el navegador no podrá iniciar sesión.

Las variables de sesión y de bloqueo (`SESSION_*`, `LOGIN_*`) no están en el `.env.example` original. Se añaden al `.env` solo si quieres cambiar los valores por defecto.

### 6.3 Reglas importantes de coherencia

| Regla | Consecuencia si no se cumple |
|---|---|
| `CORS_ORIGINS` debe ser exactamente el origen del navegador (`http://www.mediomundo.local`, sin `/` final) | Login rechazado con `ORIGIN_NOT_ALLOWED` |
| Todos los usuarios deben entrar por `www.mediomundo.local`, **no por la IP** | Login rechazado por CORS y la cookie de dominio no coincide |
| `COOKIE_SECURE=false` mientras no haya HTTPS | Con `true`, el navegador descarta la cookie y la sesión no se mantiene |
| `TRUST_PROXY=true` solo porque Nginx está delante | Sin él, todos los clientes aparecen con la IP `127.0.0.1` en auditoría y logs |
| No usar comodines en `CORS_ORIGINS` | El backend no arranca |

### 6.4 Configuración del frontend (`config.js`)

```bash
sudo -u municipal nano /opt/municipal/app/frontend/www/config.js
```

```js
/* API en el mismo origen: vacío = /api relativo al sitio. */
window.MUNICIPAL_API_BASE = '';

/* Login único del portal principal. */
window.MUNICIPAL_PRINCIPAL_URL = 'http://www.mediomundo.local';
```

El archivo original apuntaba a `http://www.mediomundo.local:3000` (modo IIS sin proxy). Con Nginx haciendo proxy de `/api` debe quedar vacío.

Como `config.js` viene del repositorio y aquí se modifica solo para este servidor, evita que `git pull` choque con el cambio local:

```bash
sudo -u municipal git -C /opt/municipal/app update-index --skip-worktree frontend/www/config.js
```

Con esto git ignora la modificación local. Si alguien cambia `config.js` en GitHub, `git pull` fallará avisando del conflicto: en ese caso quita la marca (`--no-skip-worktree`), guarda tu versión, haz el pull y vuelve a aplicar los valores del servidor. Una alternativa más limpia es dejar en el repositorio un `config.js` que ya funcione con Nginx (API vacía), si tu entorno local también lo permite.

---

## 7. Migraciones y datos iniciales

```bash
cd /opt/municipal/app/backend
sudo -u municipal npm run migrate
sudo -u municipal npm run migrate:status
```

`migrate:status` debe listar `001_baseline.sql` a `004_catalog_monto_concepto.sql` como aplicadas y ninguna pendiente.

Crea el administrador inicial:

```bash
sudo -u municipal npm run seed
```

Después, elimina la clave inicial del `.env`:

```bash
sudo -u municipal sed -i '/^SEED_ADMIN_PASSWORD=/d' /opt/municipal/app/backend/.env
```

> Se aplican solo los datos de referencia y el administrador. **No** ejecutes `npm run seed:demo` ni `npm run clean:users` en producción salvo que sepas lo que hacen: no revisé su contenido.

---

## 8. Servicio systemd

```bash
sudo nano /etc/systemd/system/municipal.service
```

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

| Directiva | Para qué sirve |
|---|---|
| `User` / `Group` | Corre sin privilegios, como `municipal` |
| `After` / `Wants` | Arranca después de MariaDB |
| `WorkingDirectory` | Necesario para que `dotenv` y rutas relativas funcionen |
| `Restart=on-failure` | Reinicia si el proceso cae |
| `NoNewPrivileges` | Impide escalar privilegios |
| `ProtectSystem=full` | Deja `/usr`, `/boot` y `/etc` en solo lectura para el proceso |
| `ReadWritePaths` | Únicas rutas de escritura: adjuntos y logs |

Activar e iniciar:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now municipal
sudo systemctl status municipal --no-pager
curl http://127.0.0.1:3000/api/health
```

Respuesta esperada: `{"status":"ok","database":"up"}`.

---

## 9. Nginx

### 9.1 Sitio

```bash
sudo nano /etc/nginx/sites-available/municipal
```

```nginx
server {
    listen 80;
    server_name www.mediomundo.local;

    root /opt/municipal/app/frontend/www;
    index index.html;

    # Adjuntos de hasta 10 MB (DOCUMENT_MAX_MB) + margen del multipart
    client_max_body_size 12m;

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

| Bloque | Función |
|---|---|
| `server_name` | Atiende solo `www.mediomundo.local` |
| `root` / `index` | Sirve el frontend estático; cada área tiene su `index.html` en subcarpeta |
| `client_max_body_size` | Si `DOCUMENT_MAX_MB` sube, este valor debe subir también |
| `location /api/` | Reenvía a Node conservando `Host` y la IP real del cliente |
| `location /` | Archivos estáticos; 404 si no existe |

Si cambias `DOCUMENT_MAX_MB`, ajusta `client_max_body_size` a ese valor más 2 MB.

### 9.2 Activación y permisos

```bash
sudo ln -s /etc/nginx/sites-available/municipal /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default

sudo chmod o+x /opt /opt/municipal /opt/municipal/app
sudo chmod -R o+rX /opt/municipal/app/frontend

sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
```

Los `chmod` son necesarios porque Nginx corre como `www-data` y `/opt/municipal` pertenece a otro usuario. Sin ellos aparece un **403 Forbidden**.

El `.env` (modo `600`, dueño `municipal`) sigue inaccesible para `www-data`. Solo se abre el frontend.

---

## 10. DNS en el servidor Windows

La zona `mediomundo.local` debe resolver `www` hacia la VM. En PowerShell del servidor DNS:

```powershell
# Si el registro www NO existe
Add-DnsServerResourceRecordA -Name "www" -ZoneName "mediomundo.local" -IPv4Address "192.168.78.129"
```

```powershell
# Si YA existe con otra IP
$old = Get-DnsServerResourceRecord -ZoneName "mediomundo.local" -Name "www" -RRType A
$new = $old.Clone()
$new.RecordData.IPv4Address = [System.Net.IPAddress]::Parse("192.168.78.129")
Set-DnsServerResourceRecord -ZoneName "mediomundo.local" -OldInputObject $old -NewInputObject $new
```

Si el registro `www` apuntaba a un IIS en otra máquina, este cambio lo reemplaza. Confírmalo antes de aplicarlo.

Los clientes deben usar ese servidor como DNS. Prueba desde un cliente:

```powershell
nslookup www.mediomundo.local
```

Alternativa temporal sin DNS, en `C:\Windows\System32\drivers\etc\hosts` del cliente:

```
192.168.78.129   www.mediomundo.local
```

---

## 11. Verificación

### 11.1 En el servidor

```bash
systemctl is-active mariadb municipal nginx      # active × 3
curl -s http://127.0.0.1:3000/api/health         # {"status":"ok","database":"up"}
curl -s http://127.0.0.1/api/health              # igual, pasando por Nginx
curl -sI -H "Host: www.mediomundo.local" http://127.0.0.1/ | head -1   # HTTP/1.1 200 OK
sudo -u municipal git -C /opt/municipal/app log -1 --oneline            # commit desplegado
sudo ss -tlnp | grep -E ':(80|3000|3306)\b'
```

`ss` debe mostrar `3000` y `3306` solo en `127.0.0.1`, y `80` en `0.0.0.0`.

### 11.2 Desde un cliente Windows

1. `nslookup www.mediomundo.local` devuelve `192.168.78.129`.
2. Abre `http://www.mediomundo.local` y verifica que carga el portal.
3. Inicia sesión con `admin` y la clave del seed. El sistema pedirá cambiarla en el primer acceso.
4. Abre una de las áreas (por ejemplo `/secretaria/`) y sube un adjunto de prueba.
5. Comprueba que el archivo aparece en `/var/lib/municipal/adjuntos/<ÁREA>/`.

---

## 12. Diagnóstico de problemas

| Síntoma | Causa probable | Qué revisar |
|---|---|---|
| El servicio no arranca | Variable obligatoria faltante o inválida | `journalctl -u municipal -n 50 --no-pager` |
| `EADDRINUSE` en el log | Puerto 3000 ocupado | `sudo ss -tlnp \| grep 3000` |
| 502 Bad Gateway | Node caído | `systemctl status municipal` |
| 403 Forbidden en el navegador | Permisos del frontend | Los `chmod` de la sección 9.2 |
| 404 en las áreas | Ruta mal escrita o falta `index.html` | Confirmar que existen `frontend/www/<área>/index.html` |
| `ORIGIN_NOT_ALLOWED` al iniciar sesión | Origen distinto del configurado | `CORS_ORIGINS` y entrar por el nombre, no por la IP |
| Inicia sesión pero se cierra al instante | Cookie descartada | `COOKIE_SECURE=false` y dominio coherente |
| `/api/health` da `database: down` | Credenciales o MariaDB caída | `DB_*` en `.env` y `systemctl status mariadb` |
| Error 413 al subir un adjunto | Límite de Nginx | `client_max_body_size` |
| La subida falla con error de archivo | Tipo o tamaño no permitido | Formatos válidos: pdf, jpg, jpeg, png, webp, docx, xlsx, txt |
| El cliente no resuelve el nombre | DNS | `nslookup` y el registro A del servidor Windows |
| El cliente resuelve pero no conecta | Red de la VM o firewall | VMware en Bridged, `sudo ufw status` |
| `Permission denied (publickey)` al clonar | Deploy key no registrada o mal configurada | `sudo -u municipal ssh -T git@github.com` y la clave en Deploy keys del repositorio |
| `detected dubious ownership` | `git` ejecutado con otro usuario | Usa siempre `sudo -u municipal git ...` |
| `git pull` falla por `config.js` | Cambio local en conflicto con el repositorio | Sección 6.4 |

Comandos de log:

```bash
journalctl -u municipal -f                    # log del servicio en vivo
ls /var/log/municipal                         # logs de la aplicación (app-AAAA-MM-DD.log)
sudo tail -f /var/log/nginx/error.log         # errores de Nginx
sudo tail -f /var/log/nginx/access.log        # accesos
```

---

## 13. Operación

### 13.1 Comandos habituales

```bash
sudo systemctl restart municipal       # reiniciar la API
sudo systemctl reload nginx            # aplicar cambios de Nginx sin cortar
sudo systemctl status municipal --no-pager
```

Cualquier cambio en el `.env` requiere `sudo systemctl restart municipal`.

### 13.2 Actualizar la aplicación

Primero sube los cambios a GitHub desde tu PC (`git push` a la rama desplegada). Luego, en el servidor:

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

El segundo comando lista los commits que se van a aplicar; si no muestra nada, no hay nada nuevo. `--ff-only` hace que el pull falle en vez de crear un merge cuando el servidor tiene cambios propios: revisa con `git status` en lugar de forzar. Si el pull falla, el servicio queda detenido: resuelve el error y arráncalo con `sudo systemctl start municipal`.

`config.js` conserva el valor del servidor gracias a la marca `skip-worktree` de la sección 6.4.

### 13.3 Respaldo

Base de datos:

```bash
sudo mysqldump --single-transaction municipal > /tmp/municipal-$(date +%F).sql
```

Adjuntos:

```bash
sudo tar -czf /tmp/adjuntos-$(date +%F).tar.gz -C /var/lib/municipal adjuntos
```

Respalda **ambos juntos**: la base guarda los registros y metadatos, y los archivos están en disco. Si restauras solo uno, quedarán registros sin archivo o archivos sin registro.

---

## 14. Seguridad: puntos a tener en cuenta

- Todo el tráfico va por HTTP, incluidas las contraseñas y la cookie de sesión. Es aceptable en una LAN controlada; si se añade HTTPS, hay que poner `COOKIE_SECURE=true` y cambiar `CORS_ORIGINS` y `MUNICIPAL_PRINCIPAL_URL` a `https://`.
- El backend desactiva HSTS a propósito (`app.js`), porque la red opera solo en HTTP.
- MariaDB y Node escuchan solo en `127.0.0.1`.
- El `.env` tiene permisos `600` y pertenece al usuario `municipal`.
- Cambia la contraseña del administrador en el primer inicio de sesión y elimina `SEED_ADMIN_PASSWORD` del `.env`.
- Los adjuntos viven fuera de la raíz web y solo se sirven por el endpoint protegido del backend.
- La deploy key de GitHub es de solo lectura y sin passphrase: quien tenga acceso al usuario `municipal` puede leer el repositorio. Si el servidor se compromete, elimínala en GitHub.
- El `.env` y los adjuntos no deben estar en el repositorio. Si alguna vez se subieron, el historial de git los conserva: cambia las contraseñas expuestas.

---

## 15. Qué está verificado y qué no

**Basado en el análisis del código:** variables de entorno y sus rangos, comportamiento de CORS, cookie y CSRF, rutas de adjuntos y logs, migraciones, scripts de `package.json`, estructura del frontend.

**No verificado:**
- Ningún comando se ejecutó en tu servidor.
- La estructura del repositorio en GitHub (se asume `backend/` y `frontend/` en la raíz), su `.gitignore`, si es público o privado y el nombre de la rama.
- Que `config.js` esté versionado en el repositorio (la marca `skip-worktree` de la sección 6.4 depende de ello).
- El contenido de las migraciones SQL y de `seed:demo`/`clean:users`.
- Si el código crea las carpetas de adjuntos por área al primer uso.
- El comportamiento de `npm ci` con Node 22 (el proyecto declara `>=20`).
- El estado actual de tu zona DNS.

Si algún paso falla, guarda la salida exacta del comando y el último fragmento de `journalctl -u municipal -n 50`.
