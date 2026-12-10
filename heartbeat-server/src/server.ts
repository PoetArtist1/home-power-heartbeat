import crypto from 'node:crypto';
import http from 'node:http';
import type { AgentMetadata, HeartbeatMonitor } from './monitor.js';

const MAX_BODY_BYTES = 16 * 1024;

export interface HttpServerOptions {
  heartbeatSecret: string;
  monitor: HeartbeatMonitor;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function isAuthorized(req: http.IncomingMessage, expectedSecret: string): boolean {
  const headerSecret = req.headers['x-heartbeat-secret'];
  const authHeader = req.headers['authorization'];

  let provided: string | undefined;
  if (typeof headerSecret === 'string' && headerSecret.length > 0) {
    provided = headerSecret;
  } else if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    provided = authHeader.slice('Bearer '.length).trim();
  }

  if (!provided) {
    return false;
  }

  return crypto.timingSafeEqual(sha256(provided), sha256(expectedSecret));
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new Error('INVALID_JSON'));
        }
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

function getClientIp(req: http.IncomingMessage): string | undefined {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    return forwarded.split(',')[0]?.trim();
  }
  return req.socket.remoteAddress ?? undefined;
}

export function createHeartbeatServer(options: HttpServerOptions): http.Server {
  const { heartbeatSecret, monitor } = options;

  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const urlPath = (req.url ?? '/').split('?')[0];

    try {
      if (method === 'GET' && urlPath === '/health') {
        const state = monitor.getState();
        sendJson(res, 200, {
          ok: true,
          status: state.status,
          lastHeartbeatAt: state.lastHeartbeatAt,
          offlineSince: state.offlineSince,
          serverUptimeSec: Math.floor(process.uptime()),
        });
        return;
      }

      if (method === 'POST' && urlPath === '/heartbeat') {
        if (!isAuthorized(req, heartbeatSecret)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' });
          return;
        }

        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg === 'PAYLOAD_TOO_LARGE') {
            sendJson(res, 413, { ok: false, error: 'Payload too large' });
            return;
          }
          sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
          return;
        }

        const meta: AgentMetadata = {
          agentName:
            typeof body.agentName === 'string' && body.agentName.trim()
              ? body.agentName.trim()
              : 'home-pc',
          hostname:
            typeof body.hostname === 'string' && body.hostname.trim()
              ? body.hostname.trim()
              : undefined,
          uptimeSec:
            typeof body.uptimeSec === 'number' && Number.isFinite(body.uptimeSec)
              ? body.uptimeSec
              : undefined,
          localIps: Array.isArray(body.localIps)
            ? body.localIps.filter((ip): ip is string => typeof ip === 'string')
            : undefined,
          remoteIp: getClientIp(req),
        };

        const result = await monitor.recordHeartbeat(meta);
        sendJson(res, 200, {
          ok: true,
          status: 'ONLINE',
          recovered: result.recovered,
          serverTime: new Date().toISOString(),
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`[HTTP] Error inesperado procesando ${method} ${urlPath}: ${errMsg}`);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'Internal server error' });
      }
    }
  });
}

