import { loadConfig } from './config.js';
import { HeartbeatMonitor } from './monitor.js';
import { createHeartbeatServer } from './server.js';
import { TelegramNotifier } from './telegram.js';

function main(): void {
  const config = loadConfig();

  const notifier = new TelegramNotifier(
    config.telegramBotToken,
    config.telegramChatId,
    config.timeZone
  );

  const monitor = new HeartbeatMonitor({
    timeoutSec: config.heartbeatTimeoutSec,
    notifier,
    stateFilePath: config.stateFilePath,
  });

  const server = createHeartbeatServer({
    heartbeatSecret: config.heartbeatSecret,
    monitor,
  });

  const checkTimer = setInterval(() => {
    void monitor.checkTimeout().catch((err) => {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error(`[Watchdog] Error al verificar timeout: ${errMsg}`);
    });
  }, config.checkIntervalSec * 1000);

  server.listen(config.port, config.host, () => {
    console.log(
      `[Server] heartbeat-server escuchando en http://${config.host}:${config.port} ` +
        `(timeout: ${config.heartbeatTimeoutSec}s, chequeo cada ${config.checkIntervalSec}s)`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[Server] Señal ${signal} recibida. Cerrando ordenadamente...`);
    clearInterval(checkTimer);
    server.close((err) => {
      if (err) {
        console.error(`[Server] Error al cerrar servidor HTTP: ${err.message}`);
        process.exit(1);
      }
      console.log('[Server] Servidor detenido correctamente.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();

