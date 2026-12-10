import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HeartbeatMonitor } from '../src/monitor.js';
import { createHeartbeatServer } from '../src/server.js';
import {
  formatDuration,
  type Notifier,
  type OutageAlertPayload,
  type RecoveryAlertPayload,
} from '../src/telegram.js';

class MockNotifier implements Notifier {
  outages: OutageAlertPayload[] = [];
  recoveries: RecoveryAlertPayload[] = [];

  async sendOutageAlert(payload: OutageAlertPayload): Promise<boolean> {
    this.outages.push(payload);
    return true;
  }

  async sendRecoveryAlert(payload: RecoveryAlertPayload): Promise<boolean> {
    this.recoveries.push(payload);
    return true;
  }
}

test('formatDuration formatea correctamente segundos, minutos, horas y días', () => {
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(45_000), '45s');
  assert.equal(formatDuration(125_000), '2m 5s');
  assert.equal(formatDuration(3_723_000), '1h 2m 3s');
  assert.equal(formatDuration(90_061_000), '1d 1h 1m 1s');
});

test('HeartbeatMonitor envía una sola alerta de caída y una sola de recuperación con duración', async () => {
  let currentTime = 1_000_000;
  const notifier = new MockNotifier();
  const monitor = new HeartbeatMonitor({
    timeoutSec: 90,
    notifier,
    now: () => currentTime,
  });

  // Inicialmente está en WAITING y no dispara alertas por timeout
  assert.equal(monitor.getState().status, 'WAITING');
  assert.deepEqual(await monitor.checkTimeout(), { timedOut: false });
  assert.equal(notifier.outages.length, 0);

  // Primer heartbeat -> pasa a ONLINE sin alerta de recuperación
  const first = await monitor.recordHeartbeat({ agentName: 'mining-rig', hostname: 'RIG-01' });
  assert.equal(first.recovered, false);
  assert.equal(monitor.getState().status, 'ONLINE');

  // A los 80s sigue dentro del umbral de 90s
  currentTime += 80_000;
  assert.deepEqual(await monitor.checkTimeout(), { timedOut: false });
  assert.equal(notifier.outages.length, 0);

  // A los 95s desde el último latido supera los 90s -> alerta única de corte
  currentTime += 15_000;
  assert.deepEqual(await monitor.checkTimeout(), { timedOut: true });
  assert.equal(monitor.getState().status, 'OFFLINE');
  assert.equal(notifier.outages.length, 1);

  // Chequeos posteriores mientras sigue caído NO duplican la alerta
  currentTime += 30_000;
  assert.deepEqual(await monitor.checkTimeout(), { timedOut: false });
  assert.equal(notifier.outages.length, 1);

  // Regresa la luz y llega un nuevo heartbeat -> alerta única de recuperación
  currentTime += 60_000;
  const recovery = await monitor.recordHeartbeat({ agentName: 'mining-rig', hostname: 'RIG-01' });
  assert.equal(recovery.recovered, true);
  assert.equal(monitor.getState().status, 'ONLINE');
  assert.equal(notifier.recoveries.length, 1);
  assert.equal(notifier.recoveries[0]?.durationMs, 185_000);
});

test('HeartbeatMonitor persiste estado en disco y restaura OFFLINE tras reinicio', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-test-'));
  const stateFile = path.join(tmpDir, 'state.json');

  try {
    let nowMs = 5_000_000;
    const notifier1 = new MockNotifier();
    const monitor1 = new HeartbeatMonitor({
      timeoutSec: 90,
      notifier: notifier1,
      stateFilePath: stateFile,
      now: () => nowMs,
    });

    await monitor1.recordHeartbeat({ agentName: 'rig-casa' });
    nowMs += 95_000;
    await monitor1.checkTimeout();
    assert.equal(notifier1.outages.length, 1);

    // Simula reinicio del servidor cargando el mismo archivo de estado
    nowMs += 120_000;
    const notifier2 = new MockNotifier();
    const monitor2 = new HeartbeatMonitor({
      timeoutSec: 90,
      notifier: notifier2,
      stateFilePath: stateFile,
      now: () => nowMs,
    });

    assert.equal(monitor2.getState().status, 'OFFLINE');
    // No reenvía alerta de corte al reiniciar
    assert.deepEqual(await monitor2.checkTimeout(), { timedOut: false });
    assert.equal(notifier2.outages.length, 0);

    // Al llegar latido calcula toda la duración desde la caída original
    await monitor2.recordHeartbeat({ agentName: 'rig-casa' });
    assert.equal(notifier2.recoveries.length, 1);
    assert.equal(notifier2.recoveries[0]?.durationMs, 215_000);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Servidor HTTP valida cabecera x-heartbeat-secret y procesa POST /heartbeat', async () => {
  const notifier = new MockNotifier();
  const monitor = new HeartbeatMonitor({ timeoutSec: 90, notifier });
  const server = createHeartbeatServer({
    heartbeatSecret: 'super-secret-123',
    monitor,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // Sin secreto -> 401
    const unauthRes = await fetch(`${baseUrl}/heartbeat`, { method: 'POST' });
    assert.equal(unauthRes.status, 401);

    // Secreto incorrecto -> 401
    const badRes = await fetch(`${baseUrl}/heartbeat`, {
      method: 'POST',
      headers: { 'x-heartbeat-secret': 'wrong' },
    });
    assert.equal(badRes.status, 401);

    // Secreto correcto -> 200
    const okRes = await fetch(`${baseUrl}/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-heartbeat-secret': 'super-secret-123',
      },
      body: JSON.stringify({ agentName: 'rig-test', hostname: 'WIN-RIG' }),
    });
    assert.equal(okRes.status, 200);
    const json = (await okRes.json()) as { ok: boolean; status: string };
    assert.equal(json.ok, true);
    assert.equal(json.status, 'ONLINE');

    // GET /health -> 200
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

