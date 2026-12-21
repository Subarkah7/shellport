export const RECONNECT_MAX_ATTEMPTS = 6
const BASE_MS = 1000
const MAX_MS = 30_000

/** Jeda sebelum percobaan ke-`attempt` (mulai 1): 1s, 2s, 4s, 8s, 16s, 30s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(MAX_MS, BASE_MS * 2 ** Math.max(0, attempt - 1))
}
