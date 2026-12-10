import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Service } from 'node-windows';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const projectRoot = path.resolve(__dirname, '..');
const scriptPath = path.resolve(__dirname, 'index.js');
const envPath = path.resolve(projectRoot, '.env');

if (!fs.existsSync(scriptPath)) {
  console.error(`No se encontró ${scriptPath}. Ejecuta primero: npm run build`);
  process.exit(1);
}

if (!fs.existsSync(envPath)) {
  console.warn(
    `[AVISO] No se encontró ${envPath}. Asegúrate de copiar .env.example a .env antes de iniciar el servicio.`
  );
}

const svc = new Service({
  name: 'HomePowerHeartbeatAgent',
  description:
    'Agente de monitoreo de energía doméstica que envía heartbeats periódicos al VPS.',
  script: scriptPath,
  workingDirectory: projectRoot,
  execPath: process.execPath,
  wait: 2,
  grow: 0.5,
  maxRestarts: 100,
  abortOnError: false,
});

svc.on('install', () => {
  console.log('[OK] Servicio "HomePowerHeartbeatAgent" instalado con inicio Automático.');
  console.log('Iniciando el servicio...');
  svc.start();
});

svc.on('alreadyinstalled', () => {
  console.log('[INFO] El servicio "HomePowerHeartbeatAgent" ya estaba instalado.');
  console.log('Intentando iniciar el servicio...');
  svc.start();
});

svc.on('start', () => {
  console.log('[OK] Servicio iniciado correctamente en segundo plano.');
  console.log('Puedes verificarlo en services.msc o con: sc.exe query HomePowerHeartbeatAgent');
});

svc.on('error', (err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[ERROR] Falló la operación del servicio: ${msg}`);
  console.error('Asegúrate de ejecutar PowerShell o CMD como Administrador.');
  process.exitCode = 1;
});

console.log('Instalando servicio nativo de Windows "HomePowerHeartbeatAgent"...');
svc.install();

