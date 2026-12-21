import { X } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { useToasts } from '@renderer/lib/toast'

export function Toaster(): React.JSX.Element {
  const { toasts, dismiss } = useToasts()
  return (
    <div
      className="pointer-events-none fixed right-4 bottom-10 z-[100] flex w-80 flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          data-testid="toast"
          className={cn(
            'pointer-events-auto flex items-start gap-2 rounded-lg border bg-background p-3 text-sm shadow-lg',
            t.tone === 'error' && 'border-red-500/40'
          )}
        >
          <span className="min-w-0 flex-1">{t.message}</span>
          <button
            aria-label="Tutup notifikasi"
            className="opacity-60 hover:opacity-100"
            onClick={() => dismiss(t.id)}
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
