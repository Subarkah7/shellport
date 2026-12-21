import { z } from 'zod'

/**
 * Kontrak IPC bersama antara main, preload, dan renderer.
 * Setiap kanal punya skema Zod untuk input (divalidasi di main) dan tipe output.
 */

export { IpcChannels, type IpcChannel } from './channels'

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.string(),
  versions: z.object({
    electron: z.string(),
    chrome: z.string(),
    node: z.string()
  })
})
export type AppInfo = z.infer<typeof AppInfoSchema>

/** API yang diekspos preload ke renderer sebagai `window.api`. */
export interface ShellportApi {
  app: {
    info: () => Promise<AppInfo>
  }
}
