import { HealthResponse, ServerMessage } from '@mana/shared';

const base = import.meta.env.BASE_URL;

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${base}api/health`);
  if (!res.ok) throw new Error(`health check failed: HTTP ${res.status}`);
  return HealthResponse.parse(await res.json());
}

export type SocketStatus = { connected: boolean; rttMs?: number };

/** Opens the game socket, says hello and measures one round trip. */
export function connectSocket(onStatus: (s: SocketStatus) => void): WebSocket {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}${base}ws`);
  let pingSentAt = 0;
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ t: 'hello', client: 'web' }));
  });
  ws.addEventListener('message', (ev) => {
    const parsed = ServerMessage.safeParse(JSON.parse(String(ev.data)));
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.t === 'welcome') {
      pingSentAt = performance.now();
      ws.send(JSON.stringify({ t: 'ping', n: 1 }));
    } else if (msg.t === 'pong') {
      onStatus({ connected: true, rttMs: Math.round(performance.now() - pingSentAt) });
    }
  });
  ws.addEventListener('close', () => onStatus({ connected: false }));
  return ws;
}
