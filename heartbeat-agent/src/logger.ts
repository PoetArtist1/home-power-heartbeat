import fs from 'node:fs';
import path from 'node:path';

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB por archivo antes de rotar

export class FileAndConsoleLogger implements Logger {
  private readonly logFilePath: string;
  private dirReady = false;

  constructor(logFilePath: string) {
    this.logFilePath = logFilePath;
  }

  info(message: string): void {
    this.write('INFO', message);
  }

  warn(message: string): void {
    this.write('WARN', message);
  }

  error(message: string): void {
    this.write('ERROR', message);
  }

  private write(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
    const line = `[${new Date().toISOString()}] [${level}] ${message}`;
    if (level === 'ERROR') {
      console.error(line);
    } else if (level === 'WARN') {
      console.warn(line);
    } else {
      console.log(line);
    }

    try {
      if (!this.dirReady) {
        fs.mkdirSync(path.dirname(this.logFilePath), { recursive: true });
        this.dirReady = true;
      }
      this.rotateIfNeeded();
      fs.appendFileSync(this.logFilePath, `${line}\n`, 'utf8');
    } catch {
      // Nunca interrumpir el agente si el disco o permisos de log fallan temporalmente
    }
  }

  private rotateIfNeeded(): void {
    try {
      if (!fs.existsSync(this.logFilePath)) {
        return;
      }
      const stats = fs.statSync(this.logFilePath);
      if (stats.size >= MAX_LOG_BYTES) {
        const backupPath = `${this.logFilePath}.1`;
        if (fs.existsSync(backupPath)) {
          fs.unlinkSync(backupPath);
        }
        fs.renameSync(this.logFilePath, backupPath);
      }
    } catch {
      // Ignorar errores de rotación
    }
  }
}

