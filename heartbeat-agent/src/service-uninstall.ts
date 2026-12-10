import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Service } from 'node-windows';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const projectRoot = path.resolve(__dirname, '..');
const scriptPath = path.resolve(__dirname, 'index.js');

const svc = new Service({
  name: 'HomePowerHeartbeatAgent',
  script: scriptPath,
  workingDirectory: projectRoot,
});

svc.on('uninstall', () => {
  console.log('[OK] Servicio "HomePowerHeartbeatAgent" desinstalado correctamente.');
  console.log('Existe aún?:', svc.exists);
});

svc.on('alreadyuninstalled', () => {
  console.log('[INFO] El servicio "HomePowerHeartbeatAgent" no estaba instalado.');
});

svc.on('error', (err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[ERROR] No se pudo desinstalar el servicio: ${msg}`);
  console.error('Asegúrate de ejecutar PowerShell o CMD como Administrador.');
  process.exitCode = 1;
});

console.log('Desinstalando servicio de Windows "HomePowerHeartbeatAgent"...');
svc.uninstall();

