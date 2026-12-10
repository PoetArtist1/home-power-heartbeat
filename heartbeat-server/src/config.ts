import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Carga .env desde la raíz de heartbeat-server aunque se ejecute desde otro directorio
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export interface ServerConfig {
  port: number;
  host: string;
  heartbeatSecret: string;
  heartbeatTimeoutSec: number;
  checkIntervalSec: number;
  telegramBotToken: string;
  telegramChatId: string;
  stateFilePath: string;
  timeZone: string;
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

export function loadConfig(): ServerConfig {
  const statePathRaw = process.env.STATE_FILE_PATH?.trim() || './data/heartbeat-state.json';
  const resolvedStatePath = path.isAbsolute(statePathRaw)
    ? statePathRaw
    : path.resolve(__dirname, '..', statePathRaw);

  return {
    port: parsePositiveInt('PORT', 4821),
    host: process.env.HOST?.trim() || '0.0.0.0',
    heartbeatSecret: requireEnv('HEARTBEAT_SECRET'),
    heartbeatTimeoutSec: parsePositiveInt('HEARTBEAT_TIMEOUT_SEC', 90),
    checkIntervalSec: parsePositiveInt('CHECK_INTERVAL_SEC', 5),
    telegramBotToken: requireEnv('TELEGRAM_BOT_TOKEN'),
    telegramChatId: requireEnv('TELEGRAM_CHAT_ID'),
    stateFilePath: resolvedStatePath,
    timeZone: process.env.TIMEZONE?.trim() || 'UTC',
  };
}

