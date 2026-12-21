/// <reference types="vite/client" />
import type { ShellportApi } from '../shared/ipc'

declare global {
  interface Window {
    api: ShellportApi
  }
}
