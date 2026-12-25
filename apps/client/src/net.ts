import { type ClientMessage, HealthResponse, ServerMessage } from '@mana/shared';

const base = import.meta.env.BASE_URL;

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${base}api/health`);
  if (!res.ok) throw new Error(`health check failed: HTTP ${res.status}`);
  return HealthResponse.parse(await res.json());
}

export type SocketStatus = { connected: boolean; rttMs?: number };

export type SocketOptions = {
  token?: string;
  onStatus: (s: SocketStatus) => void;
  onMessage?: (msg: ServerMessage) => void;
};

/**
 * The game socket. Says hello (with the guest token, if any), measures a round trip, and
 * reconnects with backoff, re-subscribing to any games after a drop.
 */
export class ManaSocket {
  private ws: WebSocket | null = null;
  private readonly opts: SocketOptions;
  private readonly subs = new Set<string>();
  private retry = 0;
  private pingSentAt = 0;
  private closed = false;

  constructor(opts: SocketOptions) {
    this.opts = opts;
    this.connect();
  }

  private connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}${base}ws`);
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.retry = 0;
      this.raw({ t: 'hello', client: 'web', ...(this.opts.token ? { token: this.opts.token } : {}) });
    });
    ws.addEventListener('message', (ev) => {
      let data: unknown;
      try {
        data = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const parsed = ServerMessage.safeParse(data);
      if (!parsed.success) return;
      const msg = parsed.data;
      if (msg.t === 'welcome') {
        this.pingSentAt = performance.now();
        this.raw({ t: 'ping', n: 1 });
        for (const gameId of this.subs) this.raw({ t: 'sub', gameId });
      } else if (msg.t === 'pong') {
        this.opts.onStatus({ connected: true, rttMs: Math.round(performance.now() - this.pingSentAt) });
      }
      this.opts.onMessage?.(msg);
    });
    ws.addEventListener('close', () => {
      this.opts.onStatus({ connected: false });
      if (this.closed) return;
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    });
  }

  private raw(msg: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  send(msg: ClientMessage) {
    this.raw(msg);
  }

  subscribe(gameId: string) {
    this.subs.add(gameId);
    this.raw({ t: 'sub', gameId });
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}

/** Status-only socket for offline modes. */
export function connectSocket(onStatus: (s: SocketStatus) => void): ManaSocket {
  return new ManaSocket({ onStatus });
}
