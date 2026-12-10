export interface OutageAlertPayload {
  agentName: string;
  hostname?: string;
  lastHeartbeatAt: number;
  detectedAt: number;
  timeoutSec: number;
}

export interface RecoveryAlertPayload {
  agentName: string;
  hostname?: string;
  offlineSince: number;
  recoveredAt: number;
  durationMs: number;
}

export interface Notifier {
  sendOutageAlert(payload: OutageAlertPayload): Promise<boolean>;
  sendRecoveryAlert(payload: RecoveryAlertPayload): Promise<boolean>;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);

  return parts.join(' ');
}

export function formatTimestamp(timestampMs: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'short',
      timeStyle: 'medium',
      timeZone,
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toISOString();
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export class TelegramNotifier implements Notifier {
  private readonly apiUrl: string;
  private readonly chatId: string;
  private readonly timeZone: string;

  constructor(botToken: string, chatId: string, timeZone: string) {
    this.apiUrl = `https://api.telegram.org/bot${botToken}/sendMessage`;
    this.chatId = chatId;
    this.timeZone = timeZone;
  }

  async sendOutageAlert(payload: OutageAlertPayload): Promise<boolean> {
    const label = payload.hostname
      ? `${escapeHtml(payload.agentName)} (${escapeHtml(payload.hostname)})`
      : escapeHtml(payload.agentName);

    const message = [
      '⚡🔴 <b>CORTE DE ENERGÍA / CONEXIÓN DETECTADO</b>',
      '',
      `<b>Equipo:</b> ${label}`,
      `<b>Último latido:</b> ${escapeHtml(formatTimestamp(payload.lastHeartbeatAt, this.timeZone))}`,
      `<b>Detectado:</b> ${escapeHtml(formatTimestamp(payload.detectedAt, this.timeZone))}`,
      `<b>Umbral superado:</b> ${payload.timeoutSec}s sin respuesta`,
      '',
      'La PC de minería o el router dejaron de responder.',
    ].join('\n');

    return this.sendMessage(message);
  }

  async sendRecoveryAlert(payload: RecoveryAlertPayload): Promise<boolean> {
    const label = payload.hostname
      ? `${escapeHtml(payload.agentName)} (${escapeHtml(payload.hostname)})`
      : escapeHtml(payload.agentName);

    const duration = formatDuration(payload.durationMs);

    const message = [
      '⚡🟢 <b>ENERGÍA / CONEXIÓN RESTABLECIDA</b>',
      '',
      `<b>Equipo:</b> ${label}`,
      `<b>Caída desde:</b> ${escapeHtml(formatTimestamp(payload.offlineSince, this.timeZone))}`,
      `<b>Restablecido:</b> ${escapeHtml(formatTimestamp(payload.recoveredAt, this.timeZone))}`,
      `<b>Duración total del corte:</b> <b>${escapeHtml(duration)}</b>`,
    ].join('\n');

    return this.sendMessage(message);
  }

  private async sendMessage(htmlText: string): Promise<boolean> {
    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chat_id: this.chatId,
          text: htmlText,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        console.error(
          `[Telegram] Error HTTP ${response.status} al enviar mensaje: ${body}`
        );
        return false;
      }

      return true;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`[Telegram] Error de red al enviar notificación: ${errMsg}`);
      return false;
    }
  }
}

