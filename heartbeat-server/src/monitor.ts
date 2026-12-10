import fs from 'node:fs';
import path from 'node:path';
import type { Notifier } from './telegram.js';

export type PowerStatus = 'WAITING' | 'ONLINE' | 'OFFLINE';

export interface AgentMetadata {
  agentName: string;
  hostname?: string;
  uptimeSec?: number;
  localIps?: string[];
  remoteIp?: string;
}

export interface PersistedState {
  status: PowerStatus;
  lastHeartbeatAt: number | null;
  offlineSince: number | null;
  lastAgentMeta: AgentMetadata | null;
}

export interface MonitorOptions {
  timeoutSec: number;
  notifier: Notifier;
  stateFilePath?: string;
  now?: () => number;
}

export class HeartbeatMonitor {
  private status: PowerStatus = 'WAITING';
  private lastHeartbeatAt: number | null = null;
  private offlineSince: number | null = null;
  private lastAgentMeta: AgentMetadata | null = null;

  private readonly timeoutMs: number;
  private readonly timeoutSec: number;
  private readonly notifier: Notifier;
  private readonly stateFilePath?: string;
  private readonly now: () => number;

  constructor(options: MonitorOptions) {
    this.timeoutSec = options.timeoutSec;
    this.timeoutMs = options.timeoutSec * 1000;
    this.notifier = options.notifier;
    this.stateFilePath = options.stateFilePath;
    this.now = options.now ?? (() => Date.now());

    this.loadState();
  }

  getState(): PersistedState {
    return {
      status: this.status,
      lastHeartbeatAt: this.lastHeartbeatAt,
      offlineSince: this.offlineSince,
      lastAgentMeta: this.lastAgentMeta,
    };
  }

  async recordHeartbeat(meta: AgentMetadata): Promise<{ recovered: boolean }> {
    const timestamp = this.now();
    const previousStatus = this.status;
    const previousOfflineSince = this.offlineSince ?? this.lastHeartbeatAt ?? timestamp;

    this.lastHeartbeatAt = timestamp;
    this.lastAgentMeta = meta;
    this.status = 'ONLINE';
    this.offlineSince = null;

    this.saveState();

    if (previousStatus === 'WAITING') {
      console.log(
        `[Monitor] Primer heartbeat recibido de "${meta.agentName}". Monitoreo activo (timeout: ${this.timeoutSec}s).`
      );
      return { recovered: false };
    }

    if (previousStatus === 'OFFLINE') {
      const durationMs = Math.max(0, timestamp - previousOfflineSince);
      console.log(
        `[Monitor] Conexión restablecida desde "${meta.agentName}". Duración del corte: ${Math.round(durationMs / 1000)}s.`
      );
      await this.notifier.sendRecoveryAlert({
        agentName: meta.agentName,
        hostname: meta.hostname,
        offlineSince: previousOfflineSince,
        recoveredAt: timestamp,
        durationMs,
      });
      return { recovered: true };
    }

    return { recovered: false };
  }

  async checkTimeout(): Promise<{ timedOut: boolean }> {
    if (this.status !== 'ONLINE' || this.lastHeartbeatAt === null) {
      return { timedOut: false };
    }

    const timestamp = this.now();
    const elapsedMs = timestamp - this.lastHeartbeatAt;

    if (elapsedMs <= this.timeoutMs) {
      return { timedOut: false };
    }

    // Cambia el estado de forma síncrona antes del await para garantizar una sola alerta
    const lastSeen = this.lastHeartbeatAt;
    const agentName = this.lastAgentMeta?.agentName ?? 'home-pc';
    const hostname = this.lastAgentMeta?.hostname;

    this.status = 'OFFLINE';
    this.offlineSince = lastSeen;
    this.saveState();

    console.warn(
      `[Monitor] Timeout alcanzado (${Math.round(elapsedMs / 1000)}s sin latido). Declarando corte para "${agentName}".`
    );

    await this.notifier.sendOutageAlert({
      agentName,
      hostname,
      lastHeartbeatAt: lastSeen,
      detectedAt: timestamp,
      timeoutSec: this.timeoutSec,
    });

    return { timedOut: true };
  }

  private loadState(): void {
    if (!this.stateFilePath) {
      return;
    }
    try {
      if (!fs.existsSync(this.stateFilePath)) {
        return;
      }
      const raw = fs.readFileSync(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (
        parsed.status === 'WAITING' ||
        parsed.status === 'ONLINE' ||
        parsed.status === 'OFFLINE'
      ) {
        this.status = parsed.status;
        this.lastHeartbeatAt =
          typeof parsed.lastHeartbeatAt === 'number' ? parsed.lastHeartbeatAt : null;
        this.offlineSince =
          typeof parsed.offlineSince === 'number' ? parsed.offlineSince : null;
        this.lastAgentMeta = parsed.lastAgentMeta ?? null;
        console.log(
          `[Monitor] Estado previo restaurado desde disco: ${this.status}`
        );
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.warn(`[Monitor] No se pudo leer el estado previo (${errMsg}). Iniciando en WAITING.`);
    }
  }

  private saveState(): void {
    if (!this.stateFilePath) {
      return;
    }
    try {
      const dir = path.dirname(this.stateFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.stateFilePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.getState(), null, 2), 'utf8');
      fs.renameSync(tmpPath, this.stateFilePath);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`[Monitor] Error al guardar estado en disco: ${errMsg}`);
    }
  }
}

