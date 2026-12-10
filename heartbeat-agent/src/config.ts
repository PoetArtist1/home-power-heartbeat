import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resuelve .env relativo a la raíz del proyecto, incluso cuando corre como Windows Service desde System32
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export interface AgentConfig {
  serverUrl: string;
  heartbeatSecret: string;
  intervalSec: number;
  requestTimeoutMs: number;
  agentName: string;
  logFilePath: string;
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Falta la variable de entorno obligatoria: ${name}`);
  }
  return value;
}

function parsePositiveInt(name: string, defaultValue: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return defaultValue;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`La variable ${name} debe ser un entero positivo. Valor recibido: "${raw}"`);
  }
  return parsed;
}

export function loadAgentConfig(): AgentConfig {
  const serverUrl = requireEnv('SERVER_URL');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(serverUrl);
  } catch {
    throw new Error(`SERVER_URL no es una URL válida: "${serverUrl}"`);
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`SERVER_URL debe usar http:// o https://. Recibido: "${serverUrl}"`);
  }

  const logPathRaw = process.env.LOG_FILE_PATH?.trim() || './logs/agent.log';
  const resolvedLogPath = path.isAbsolute(logPathRaw)
    ? logPathRaw
    : path.resolve(__dirname, '..', logPathRaw);

  return {
    serverUrl: parsedUrl.toString(),
    heartbeatSecret: requireEnv('HEARTBEAT_SECRET'),
    intervalSec: parsePositiveInt('HEARTBEAT_INTERVAL_SEC', 20),
    requestTimeoutMs: parsePositiveInt('HEARTBEAT_REQUEST_TIMEOUT_MS', 5000),
    agentName: process.env.AGENT_NAME?.trim() || os.hostname() || 'mining-rig-casa',
    logFilePath: resolvedLogPath,
  };
}

