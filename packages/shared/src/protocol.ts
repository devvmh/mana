import { z } from 'zod';

/** Messages the client may send. Everything from the client is untrusted and parsed with these. */
export const ClientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), client: z.string().max(64) }),
  z.object({ t: z.literal('ping'), n: z.number().int().nonnegative() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('welcome'), engineVersion: z.string() }),
  z.object({ t: z.literal('pong'), n: z.number().int(), serverTime: z.number() }),
  z.object({ t: z.literal('error'), reason: z.string() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export const HealthResponse = z.object({ ok: z.literal(true), engineVersion: z.string() });
export type HealthResponse = z.infer<typeof HealthResponse>;
