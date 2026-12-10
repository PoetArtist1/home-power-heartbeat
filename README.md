# home-power-heartbeat

Sistema completo en **TypeScript** para detectar cortes de energía eléctrica en tu hogar y recibir alertas instantáneas en **Telegram** cuando se va la luz y cuando regresa (indicando la duración exacta del corte).

---

## Cómo funciona

```text
[PC de Minería (Windows)]                     [VPS Linux (24/7)]
  BIOS: AC Power Recovery = Power On            heartbeat-server (systemd)
  Servicio nativo de Windows (Automatic)   --->   POST /heartbeat (cada 20s)
  heartbeat-agent                                 Si pasan > 90s sin latido:
  (arranca antes del inicio de sesión)              -> Alerta única a Telegram (🔴 Corte)
                                                  Cuando vuelve el latido:
                                                    -> Alerta única a Telegram (🟢 Restablecido + duración)
```

1. **`heartbeat-agent`**: Se instala como un **Servicio nativo de Windows** (`Automatic`). Cuando regresa la luz, la PC enciende sola por BIOS (*AC Power Recovery*) y el servicio arranca en segundo plano antes de que nadie inicie sesión en Windows. Envía un `POST /heartbeat` inmediato al arrancar y luego cada `20` segundos con un timeout de `5` segundos, tolerando errores de red mientras Windows termina de levantar el Wi-Fi/Ethernet.
2. **`heartbeat-server`**: Corre como servicio `systemd` en un VPS Linux, valida el secreto compartido en la cabecera `x-heartbeat-secret`, persiste el estado en disco para evitar alertas duplicadas ante reinicios y vigila que no transcurran más de `HEARTBEAT_TIMEOUT_SEC` (por defecto `90` segundos) sin recibir latidos.

---

## Estructura del proyecto

```text
home-power-heartbeat/
├── .env.example                 # Referencia general de variables
├── .gitignore                   # Exclusiones para Node, TS, Windows y Linux
├── README.md
├── heartbeat-server/            # Servidor para el VPS Linux (systemd)
│   ├── .env.example
│   ├── package.json
│   ├── tsconfig.json
│   ├── deploy/
│   │   └── heartbeat-server.service
│   ├── src/
│   │   ├── config.ts
│   │   ├── index.ts
│   │   ├── monitor.ts
│   │   ├── server.ts
│   │   └── telegram.ts
│   └── tests/
│       └── monitor.test.ts
└── heartbeat-agent/             # Agente para la PC Windows (Windows Service)
    ├── .env.example
    ├── package.json
    ├── tsconfig.json
    ├── src/
    │   ├── config.ts
    │   ├── heartbeat.ts
    │   ├── index.ts
    │   ├── logger.ts
    │   ├── service-install.ts
    │   ├── service-uninstall.ts
    │   └── types/node-windows.d.ts
    └── tests/
        └── heartbeat.test.ts
```

---

## 1. Crear el bot en Telegram con `@BotFather` y obtener el `CHAT_ID`

### Paso 1.1: Crear el bot y obtener `TELEGRAM_BOT_TOKEN`
1. Abre Telegram y busca el usuario oficial **`@BotFather`** (verificado con check azul).
2. Envía el comando `/newbot`.
3. Escribe el nombre visible de tu bot (ejemplo: `Monitor Luz Casa`).
4. Escribe el username del bot, que debe terminar en `bot` (ejemplo: `mi_casa_power_bot`).
5. `@BotFather` te responderá con un token similar a:
   `123456789:ABCdefGHIjklMNOpqrsTUVwxyz`
   Guarda ese valor como **`TELEGRAM_BOT_TOKEN`**.

### Paso 1.2: Iniciar conversación con tu bot
1. En el mensaje de `@BotFather`, haz clic en el enlace `t.me/tu_bot` y presiona **Iniciar** (o envía `/start` o cualquier mensaje como `hola`).
   > **Importante:** Telegram no permite que un bot te escriba primero si nunca has iniciado una conversación con él.

### Paso 1.3: Obtener tu `TELEGRAM_CHAT_ID`
1. Abre en tu navegador la siguiente URL reemplazando `<TU_TOKEN>` por el token real:
   ```text
   https://api.telegram.org/bot<TU_TOKEN>/getUpdates
   ```
2. En la respuesta JSON busca el bloque `"chat":{"id": 123456789, ...}`.
3. Ese número (por ejemplo `123456789`, o negativo como `-1001234567890` si usas un grupo) es tu **`TELEGRAM_CHAT_ID`**.

*(Si `"result": []` aparece vacío, envía otro mensaje a tu bot en Telegram y recarga la URL.)*

---

## 2. Despliegue de `heartbeat-server` en el VPS Linux (`systemd`)

Requisitos en el VPS: **Node.js >= 20**, **npm** y **git**.

### Paso 2.1: Clonar y compilar
```bash
sudo mkdir -p /opt/home-power-heartbeat
sudo chown -R $USER:$USER /opt/home-power-heartbeat
git clone https://github.com/tu-usuario/home-power-heartbeat.git /opt/home-power-heartbeat
cd /opt/home-power-heartbeat/heartbeat-server
npm ci
npm run build
```

### Paso 2.2: Configurar variables de entorno
Genera un secreto aleatorio seguro:
```bash
openssl rand -hex 32
```
Crea el archivo `.env` a partir de la plantilla:
```bash
cp .env.example .env
nano .env
```
Completa al menos:
- `HEARTBEAT_SECRET`: el secreto generado con `openssl rand -hex 32`.
- `TELEGRAM_BOT_TOKEN`: el token de `@BotFather`.
- `TELEGRAM_CHAT_ID`: tu chat ID.
- `TIMEZONE`: tu zona horaria IANA (ej. `America/Caracas`, `America/Bogota`, `Europe/Madrid`).

### Paso 2.3: Instalar y activar el servicio `systemd`
Revisa que `User=`, `Group=` y las rutas en `deploy/heartbeat-server.service` coincidan con tu usuario del VPS (por defecto `ubuntu` y `/opt/home-power-heartbeat`). Si usas otro usuario (ej. `root` o `deploy`), edita el archivo antes de copiarlo:

```bash
sudo cp deploy/heartbeat-server.service /etc/systemd/system/heartbeat-server.service
sudo systemctl daemon-reload
sudo systemctl enable --now heartbeat-server
```

Verifica que esté corriendo correctamente:
```bash
sudo systemctl status heartbeat-server
sudo journalctl -u heartbeat-server -f
```

### Paso 2.4: Exponer con HTTPS (Recomendado)
Configura **Caddy** o **Nginx + Certbot** delante del puerto `4821` (y en `.env` puedes dejar `HOST=127.0.0.1`) para que el tráfico del `HEARTBEAT_SECRET` viaje cifrado por TLS:

Ejemplo rápido con **Caddy** (`/etc/caddy/Caddyfile`):
```caddyfile
heartbeat.tudominio.com {
    reverse_proxy 127.0.0.1:4821
}
```
Si usas firewall (`ufw`), abre únicamente `80/tcp` y `443/tcp` (o el puerto `4821/tcp` si pruebas sin proxy inverso).

---

## 3. Configuración de la PC de minería (Windows)

### Paso 3.1: Activar encendido automático en BIOS/UEFI
Para que la PC encienda sola cuando regrese la electricidad:
1. Reinicia la PC y entra a la BIOS/UEFI (`DEL`, `F2`, `F10` o `F12` según tu placa base).
2. Ve a **Power Management** / **APM Configuration** / **ACPI**.
3. Busca **Restore on AC Power Loss** (o *AC Power Recovery* / *After Power Loss*).
4. Cambia el valor a **`Power On`** (o *Always On*).
5. Guarda los cambios y sal.

### Paso 3.2: Instalar `heartbeat-agent` como Servicio nativo de Windows
Requisitos en Windows: **Node.js >= 20** instalado a nivel de sistema.

1. Clona o copia el repositorio en una ruta fija sin espacios problemáticos, por ejemplo `C:\services\home-power-heartbeat`.
2. Abre **PowerShell como Administrador** y ve a la carpeta del agente:
   ```powershell
   cd C:\services\home-power-heartbeat\heartbeat-agent
   npm ci
   npm run build
   ```
3. Crea y edita el archivo `.env`:
   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```
   Asegúrate de configurar:
   - `SERVER_URL=https://heartbeat.tudominio.com/heartbeat` (o `http://IP_DEL_VPS:4821/heartbeat`)
   - `HEARTBEAT_SECRET=...` (exactamente igual al de `heartbeat-server`)
   - `HEARTBEAT_INTERVAL_SEC=20`
   - `HEARTBEAT_REQUEST_TIMEOUT_MS=5000`
   - `AGENT_NAME=mining-rig-casa`
4. Instala e inicia el servicio nativo de Windows:
   ```powershell
   npm run service:install
   ```
5. Verifica que el servicio quedó en modo **Automático** (`AUTO_START`) y en ejecución (`RUNNING`):
   ```powershell
   sc.exe qc HomePowerHeartbeatAgent
   sc.exe query HomePowerHeartbeatAgent
   ```
   También puedes abrir `services.msc` y buscar **`HomePowerHeartbeatAgent`**.
6. Para revisar los logs en tiempo real:
   ```powershell
   Get-Content .\logs\agent.log -Wait -Tail 30
   ```

Para desinstalar el servicio en el futuro (desde PowerShell como Administrador):
```powershell
npm run service:uninstall
```

---

## 4. Pruebas y verificación

### Ejecutar pruebas unitarias
En `heartbeat-server`:
```bash
npm test
```
En `heartbeat-agent`:
```bash
npm test
```

### Prueba real de corte y recuperación
1. Con ambos servicios corriendo, verifica que `heartbeat-server` recibió el primer latido en `journalctl -u heartbeat-server -f` o consultando `GET /health`.
2. Detén temporalmente el servicio en Windows (`Stop-Service HomePowerHeartbeatAgent`) o desconecta el cable de red.
3. Tras 90 segundos, recibirás en Telegram el mensaje:
   `⚡🔴 CORTE DE ENERGÍA / CONEXIÓN DETECTADO`
4. Vuelve a iniciar el servicio (`Start-Service HomePowerHeartbeatAgent`) o reconecta la red.
5. Inmediatamente recibirás en Telegram:
   `⚡🟢 ENERGÍA / CONEXIÓN RESTABLECIDA` con la duración total del corte.

---

## Endpoints de `heartbeat-server`

| Método | Ruta | Auth | Descripción |
| --- | --- | --- | --- |
| `POST` | `/heartbeat` | Cabecera `x-heartbeat-secret` o `Authorization: Bearer <secreto>` | Registra el latido del agente y dispara alerta de recuperación si estaba `OFFLINE`. |
| `GET` | `/health` | Pública | Devuelve el estado actual (`WAITING`, `ONLINE`, `OFFLINE`), `lastHeartbeatAt` y `offlineSince`. |

