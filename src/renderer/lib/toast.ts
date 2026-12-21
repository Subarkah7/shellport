import { create } from 'zustand'

export interface Toast {
  id: number
  message: string
  tone: 'error' | 'info'
}

interface ToastState {
  toasts: Toast[]
  push: (message: string, tone?: Toast['tone']) => void
  dismiss: (id: number) => void
}

let nextId = 1
const TTL_MS = 6000

export const useToasts = create<ToastState>()((set, get) => ({
  toasts: [],
  push: (message, tone = 'error') => {
    // Jangan menumpuk pesan yang sama berulang kali.
    if (get().toasts.some((t) => t.message === message)) return
    const id = nextId++
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone }] }))
    setTimeout(() => get().dismiss(id), TTL_MS)
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}))

/** Pesan ramah dari error apa pun (buang prefiks IPC Electron). */
export function friendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const msg = raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  if (!msg || /^Access denied/.test(msg)) return 'Terjadi kesalahan. Coba lagi.'
  return msg
}

export function toastError(err: unknown): void {
  useToasts.getState().push(friendlyError(err))
}
