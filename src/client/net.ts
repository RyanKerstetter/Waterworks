import { io, type Socket } from 'socket.io-client';

export const socket: Socket = io({ transports: ['websocket', 'polling'] });

export type Result<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string };

/** Emit an event and wait for the server's acknowledgement. */
export function call<T = Record<string, unknown>>(event: string, payload: unknown = {}): Promise<Result<T>> {
  return new Promise((resolve) => {
    socket.timeout(8000).emit(event, payload, (err: unknown, res: Result<T>) => {
      if (err) resolve({ ok: false, error: "The server didn't answer. Check your connection." });
      else resolve(res);
    });
  });
}
