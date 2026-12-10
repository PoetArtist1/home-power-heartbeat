import { loadAgentConfig } from './config.js';
import { HeartbeatRunner } from './heartbeat.js';
import { FileAndConsoleLogger } from './logger.js';

function main(): void {
  const config = loadAgentConfig();
  const logger = new FileAndConsoleLogger(config.logFilePath);

  const runner = new HeartbeatRunner({
    serverUrl: config.serverUrl,
    heartbeatSecret: config.heartbeatSecret,
    intervalSec: config.intervalSec,
    requestTimeoutMs: config.requestTimeoutMs,
    agentName: config.agentName,
    logger,
  });

  // Captura defensiva para evitar caídas del servicio por errores transitorios imprevistos
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    logger.error(`Promesa rechazada no controlada capturada: ${msg}`);
  });

  process.on('uncaughtException', (err) => {
    logger.error(`Excepción no controlada capturada: ${err.message}`);
  });

  const shutdown = (signal: string) => {
    logger.info(`Señal ${signal} recibida. Deteniendo heartbeat-agent...`);
    runner.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  runner.start();
}

main();

