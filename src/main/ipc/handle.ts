import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'
import type { IpcChannel } from '../../shared/ipc'
import { logError } from '../log'

export interface HandleOptions {
  /** Jika diisi dan mengembalikan false, permintaan ditolak (mis. vault terkunci). */
  guard?: () => boolean
}

/**
 * Mendaftarkan handler `invoke` dengan validasi input Zod.
 * Input yang tidak valid ditolak sebelum menyentuh logika handler.
 */
export function handle<S extends z.ZodType, R>(
  channel: IpcChannel,
  schema: S,
  handler: (input: z.infer<S>, event: IpcMainInvokeEvent) => R | Promise<R>,
  options: HandleOptions = {}
): void {
  ipcMain.handle(channel, async (event, raw: unknown) => {
    if (options.guard && !options.guard()) {
      throw new Error(`Access denied for ${channel}`)
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      throw new Error(`Invalid payload for ${channel}`)
    }
    try {
      return await handler(parsed.data, event)
    } catch (e) {
      // Detail ke log (disensor); renderer hanya menerima pesan generik.
      logError(channel, e)
      // Electron hanya meneruskan `message` ke renderer; `cause` tetap di main.
      throw new Error('Terjadi kesalahan internal', { cause: e })
    }
  })
}
