import os from 'node:os';
import type { Logger } from './logger.js';

export interface HeartbeatRunnerOptions {
  serverUrl: string;
  heartbeatSecret: string;
  intervalSec: number;
  requestTimeoutMs: number;
  agentName: string;
  logger: Logger;
  fetchFn?: typeof fetch;
}

function getLocalIPv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ips.push(entry.address);
      }
    }
  }

  return ips;
}

export class HeartbeatRunner {
  private readonly options: HeartbeatRunnerOptions;
  private readonly fetchFn: typeof fetch;
  private timer: NodeJS.Timeout | null = null;
  private activeController: AbortController | null = null;
  private inFlight = false;
  private stopped = false;
  private consecutiveFailures = 0;

  constructor(options: HeartbeatRunnerOptions) {
    this.options = options;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.stopped = false;
    const { intervalSec, requestTimeoutMs, serverUrl, logger } = this.options;

    logger.info(
      `Agente iniciado. Enviando heartbeat inmediato a ${serverUrl} y luego cada ${intervalSec}s (timeout: ${requestTimeoutMs}ms).`
    );

    // Envío inmediato al arrancar el servicio
    void this.sendOnce();

    // Ciclo periódico protegido contra solapamientos
    this.timer = setInterval(() => {
      void this.sendOnce();
    }, intervalSec * 1000);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
    this.options.logger.info('Agente detenido.');
  }

  async sendOnce(): Promise<boolean> {
    if (this.stopped || this.inFlight) {
      return false;
    }

    this.inFlight = true;
    const controller = new AbortController();
    this.activeController = controller;
    const timeoutHandle = setTimeout(() => controller.abort(), this.options.requestTimeoutMs);

    try {
      const payload = {
        agentName: this.options.agentName,
        hostname: os.hostname(),
        uptimeSec: Math.floor(os.uptime()),
        localIps: getLocalIPv4Addresses(),
        sentAt: new Date().toISOString(),
      };

      const response = await this.fetchFn(this.options.serverUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-heartbeat-secret': this.options.heartbeatSecret,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        this.consecutiveFailures += 1;
        this.options.logger.warn(
          `Respuesta HTTP ${response.status} del servidor (fallo #${this.consecutiveFailures}): ${errBody}`
        );
        return false;
      }

      if (this.consecutiveFailures > 0) {
        this.options.logger.info(
          `Conexión restablecida con el VPS tras ${this.consecutiveFailures} intento(s) fallido(s).`
        );
      } else {
        this.options.logger.info('Heartbeat enviado correctamente (200 OK).');
      }
      this.consecutiveFailures = 0;
      return true;
    } catch (error) {
      if (this.stopped) {
        return false;
      }
      this.consecutiveFailures += 1;
      const errMsg = this.formatNetworkError(error);
      this.options.logger.warn(
        `No se pudo enviar heartbeat (intento fallido #${this.consecutiveFailures}): ${errMsg}. Reintentando en ${this.options.intervalSec}s.`
      );
      return false;
    } finally {
      clearTimeout(timeoutHandle);
      if (this.activeController === controller) {
        this.activeController = null;
      }
      this.inFlight = false;
    }
  }

  private formatNetworkError(error: unknown): string {
    if (error instanceof Error) {
      if (error.name === 'AbortError' || error.name === 'TimeoutError') {
        return `Timeout de ${this.options.requestTimeoutMs}ms agotado`;
      }
      const cause = (error as Error & { cause?: unknown }).cause;
      if (cause instanceof Error && cause.message) {
        return `${error.message} (${cause.message})`;
      }
      return error.message;
    }
    return String(error);
  }
}

