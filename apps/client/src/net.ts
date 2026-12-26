import { type ClientMessage, HealthResponse, ServerMessage } from '@mana/shared';

const base = import.meta.env.BASE_URL;

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${base}api/health`);
  if (!res.ok) throw new Error(`health check failed: HTTP ${res.status}`);
  return HealthResponse.parse(await res.json());
}

export type SocketStatus = {
  connected: boolean;
  /** Smoothed round trip, in ms. */
  rttMs?: number;
  /** Moves waiting to be sent once the connection is back. */
  queued?: number;
};

export type SocketOptions = {
  token?: string;
  onStatus: (s: SocketStatus) => void;
  onMessage?: (msg: ServerMessage) => void;
};

/** Ping this often while connected; a link with no answer within PONG_TIMEOUT is dead. */
export const HEARTBEAT_MS = 5000;
export const PONG_TIMEOUT_MS = 4000;
/** Give up on a connection attempt that hasn't been welcomed by then. */
export const HANDSHAKE_MS = 6000;
/** Moves kept while disconnected (the oldest beyond this are dropped). */
const MAX_QUEUE = 30;

/**
 * The game socket, built to survive flaky links (phones sleeping, Wi-Fi to mobile, servers
 * restarting):
 * - says hello (with the guest token, if any) and re-subscribes to its games after every reconnect;
 * - pings every few seconds and treats a silent link as dead (a half-open socket never closes
 *   by itself), then reconnects with jittered exponential backoff;
 * - reconnects at once when the browser comes back online or the tab wakes up;
 * - queues game commands sent while disconnected and sends them, in order, once back (the
 *   server checks each one's expected version, so a stale one is rejected and resynced);
 * - reports a smoothed round-trip time.
 */
export class ManaSocket {
  private ws: WebSocket | null = null;
  private readonly opts: SocketOptions;
  private readonly subs = new Set<string>();
  private readonly queue: ClientMessage[] = [];
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private pingN = 0;
  private pings = new Map<number, number>();
  private rtt: number | undefined;
  private ready = false;
  private closed = false;
  /** Tests: ignore everything the server says, as a dead link would. */
  stalled = false;

  constructor(opts: SocketOptions) {
    this.opts = opts;
    this.connect();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.reconnectNow());
      window.addEventListener('offline', () => this.drop(this.ws));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (!this.ws) this.reconnectNow();
          else this.ping();
        }
      });
    }
  }

  get connected(): boolean {
    return this.ready;
  }

  private status() {
    this.opts.onStatus({
      connected: this.ready,
      ...(this.rtt !== undefined && this.ready ? { rttMs: Math.round(this.rtt) } : {}),
      ...(this.queue.length ? { queued: this.queue.length } : {}),
    });
  }

  private connect() {
    this.retryTimer = null;
    if (this.closed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}${base}ws`);
    this.ws = ws;
    ws.addEventListener('open', () => {
      if (ws !== this.ws) return;
      this.raw({ t: 'hello', client: 'web', ...(this.opts.token ? { token: this.opts.token } : {}) });
    });
    ws.addEventListener('message', (ev) => {
      if (ws !== this.ws || this.stalled) return;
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
        this.retry = 0;
        this.ready = true;
        for (const gameId of this.subs) this.raw({ t: 'sub', gameId });
        // Moves made while away go out now, in order.
        for (const m of this.queue.splice(0)) this.raw(m);
        this.startBeat();
        this.ping();
        this.status();
      } else if (msg.t === 'pong') {
        const sent = this.pings.get(msg.n);
        this.pings.clear();
        if (sent !== undefined) {
          const rtt = performance.now() - sent;
          this.rtt = this.rtt === undefined ? rtt : this.rtt * 0.7 + rtt * 0.3;
          this.status();
        }
      }
      this.opts.onMessage?.(msg);
    });
    ws.addEventListener('close', () => this.drop(ws));
    ws.addEventListener('error', () => this.drop(ws));
    // A socket that never gets as far as the server's welcome is as dead as a silent one.
    setTimeout(() => {
      if (this.ws === ws && !this.ready) this.drop(ws);
    }, HANDSHAKE_MS);
  }

  private startBeat() {
    if (this.beat) clearInterval(this.beat);
    this.beat = setInterval(() => this.ping(), HEARTBEAT_MS);
  }

  /** Send a ping; no answer in time means the link is dead. */
  private ping() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const n = ++this.pingN;
    this.pings.set(n, performance.now());
    this.raw({ t: 'ping', n });
    setTimeout(() => {
      if (this.ws === ws && this.pings.has(n)) this.drop(ws);
    }, PONG_TIMEOUT_MS);
  }

  /** This socket is gone (closed, errored or silent): forget it and try again soon. */
  private drop(ws: WebSocket | null) {
    if (!ws || ws !== this.ws) return;
    this.ws = null;
    this.ready = false;
    this.pings.clear();
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    try {
      ws.close();
    } catch {
      // Already closing.
    }
    this.status();
    if (this.closed || this.retryTimer) return;
    // Exponential backoff with jitter, so a restarted server isn't hit by everyone at once.
    const delay = Math.min(10_000, 500 * 2 ** this.retry++) * (0.5 + Math.random() * 0.5);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  /** Try again right away (back online, tab woke up). */
  reconnectNow() {
    if (this.closed || this.ready) return;
    if (this.ws) this.drop(this.ws);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retry = 0;
    this.connect();
  }

  private raw(msg: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** Send now, or, for game commands, as soon as the connection is back. */
  send(msg: ClientMessage) {
    if (this.ready && this.raw(msg)) return;
    if (msg.t !== 'cmd') return;
    this.queue.push(msg);
    if (this.queue.length > MAX_QUEUE) this.queue.shift();
    this.status();
  }

  subscribe(gameId: string) {
    this.subs.add(gameId);
    if (this.ready) this.raw({ t: 'sub', gameId });
  }

  /** Tests: cut the connection as a network drop would. */
  kill() {
    this.drop(this.ws);
  }

  close() {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.beat) clearInterval(this.beat);
    this.ws?.close();
  }
}

/** Status-only socket for offline modes. */
export function connectSocket(onStatus: (s: SocketStatus) => void): ManaSocket {
  return new ManaSocket({ onStatus });
}
