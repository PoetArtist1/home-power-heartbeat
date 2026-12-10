import assert from 'node:assert/strict';
import test from 'node:test';
import { HeartbeatRunner } from '../src/heartbeat.js';
import type { Logger } from '../src/logger.js';

class MemoryLogger implements Logger {
  logs: Array<{ level: string; message: string }> = [];
  info(message: string): void {
    this.logs.push({ level: 'INFO', message });
  }
  warn(message: string): void {
    this.logs.push({ level: 'WARN', message });
  }
  error(message: string): void {
    this.logs.push({ level: 'ERROR', message });
  }
}

test('HeartbeatRunner envía un heartbeat inmediato al arrancar y maneja errores de red sin lanzar excepciones', async () => {
  const logger = new MemoryLogger();
  let calls = 0;

  const mockFetch: typeof fetch = async (_input, init) => {
    calls += 1;
    assert.equal(init?.method, 'POST');
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers['x-heartbeat-secret'], 'secret-xyz');

    if (calls === 1) {
      // Simula tarjeta de red aún sin conexión al arrancar Windows
      throw new TypeError('fetch failed', {
        cause: new Error('connect ENETUNREACH'),
      });
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const runner = new HeartbeatRunner({
    serverUrl: 'https://example.com/heartbeat',
    heartbeatSecret: 'secret-xyz',
    intervalSec: 60,
    requestTimeoutMs: 5000,
    agentName: 'rig-test',
    logger,
    fetchFn: mockFetch,
  });

  // Primer envío falla por red sin lanzar excepción no controlada
  const firstOk = await runner.sendOnce();
  assert.equal(firstOk, false);
  assert.equal(calls, 1);
  assert.ok(logger.logs.some((l) => l.level === 'WARN' && l.message.includes('ENETUNREACH')));

  // Segundo envío tiene éxito y registra recuperación de conexión
  const secondOk = await runner.sendOnce();
  assert.equal(secondOk, true);
  assert.equal(calls, 2);
  assert.ok(logger.logs.some((l) => l.level === 'INFO' && l.message.includes('restablecida')));
});

test('HeartbeatRunner respeta el timeout configurado de 5 segundos (o menor en test)', async () => {
  const logger = new MemoryLogger();

  const slowFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  const runner = new HeartbeatRunner({
    serverUrl: 'https://example.com/heartbeat',
    heartbeatSecret: 'secret-xyz',
    intervalSec: 20,
    requestTimeoutMs: 50,
    agentName: 'rig-timeout',
    logger,
    fetchFn: slowFetch,
  });

  const ok = await runner.sendOnce();
  assert.equal(ok, false);
  assert.ok(logger.logs.some((l) => l.level === 'WARN' && l.message.includes('Timeout de 50ms')));
});

test('HeartbeatRunner start() dispara el primer heartbeat inmediatamente y stop() limpia el timer', async () => {
  const logger = new MemoryLogger();
  let calls = 0;

  const okFetch: typeof fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const runner = new HeartbeatRunner({
    serverUrl: 'https://example.com/heartbeat',
    heartbeatSecret: 'secret-xyz',
    intervalSec: 60,
    requestTimeoutMs: 5000,
    agentName: 'rig-start',
    logger,
    fetchFn: okFetch,
  });

  runner.start();
  await new Promise((r) => setTimeout(r, 20));
  runner.stop();

  assert.equal(calls, 1);
});

