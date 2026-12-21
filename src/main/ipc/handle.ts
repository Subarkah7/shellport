import { ipcMain } from 'electron'
import type { z } from 'zod'
import type { IpcChannel } from '../../shared/ipc'

/**
 * Mendaftarkan handler `invoke` dengan validasi input Zod.
 * Input yang tidak valid ditolak sebelum menyentuh logika handler.
 */
export function handle<S extends z.ZodType, R>(
  channel: IpcChannel,
  schema: S,
  handler: (input: z.infer<S>) => R | Promise<R>
): void {
  ipcMain.handle(channel, async (_event, raw: unknown) => {
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      throw new Error(`Invalid payload for ${channel}`)
    }
    return handler(parsed.data)
  })
}
