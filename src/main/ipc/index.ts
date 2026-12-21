import { registerAppIpc } from './app'

/** Satu file per domain; daftarkan semuanya di sini. */
export function registerIpc(): void {
  registerAppIpc()
}
