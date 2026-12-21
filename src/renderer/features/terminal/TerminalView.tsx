import { useEffect, useRef } from 'react'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { RotateCw, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { attachTerminal, useSessionsStore, type SessionTab } from '@renderer/stores/sessions'

export const SCROLLBACK_LINES = 10_000

const DARK_THEME: ITheme = {
  background: '#16181d',
  foreground: '#e6e6e6',
  cursor: '#e6e6e6',
  selectionBackground: '#3b4252'
}

const isMac = navigator.platform.toLowerCase().includes('mac')

export function TerminalView({
  tab,
  active
}: {
  tab: SessionTab
  active: boolean
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const closeSession = useSessionsStore((s) => s.closeSession)
  const sessionId = tab.id

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new Terminal({
      scrollback: SCROLLBACK_LINES,
      fontFamily: 'Menlo, "SF Mono", Monaco, Consolas, "DejaVu Sans Mono", monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme: DARK_THEME
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, '_blank')))
    const unicode = new Unicode11Addon()
    term.loadAddon(unicode)
    term.unicode.activeVersion = '11'
    term.open(container)
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      term.loadAddon(webgl)
    } catch {
      // WebGL tidak tersedia: pakai renderer DOM bawaan.
    }

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      const mod = isMac ? e.metaKey : e.ctrlKey
      const key = e.key.toLowerCase()
      // Ctrl/Cmd+Shift+C / V (Linux & Windows); di macOS Cmd+C/V ditangani menu Edit.
      if (mod && e.shiftKey && key === 'c') {
        const sel = term.getSelection()
        if (sel) void navigator.clipboard.writeText(sel)
        return false
      }
      if (mod && e.shiftKey && key === 'v') {
        void navigator.clipboard.readText().then((text) => text && term.paste(text))
        return false
      }
      return true
    })

    const onInput = term.onData((data) => window.api.session.write(sessionId, data))
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    const onResize = term.onResize(({ cols, rows }) => {
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => void window.api.session.resize(sessionId, cols, rows), 80)
    })
    const detach = attachTerminal(sessionId, (chunk) => term.write(chunk))

    const observer = new ResizeObserver(() => {
      // Hanya fit saat terlihat; elemen tersembunyi berukuran 0.
      if (container.offsetWidth > 0 && container.offsetHeight > 0) fit.fit()
    })
    observer.observe(container)

    termRef.current = term
    fitRef.current = fit
    return () => {
      clearTimeout(resizeTimer)
      observer.disconnect()
      detach()
      onInput.dispose()
      onResize.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [sessionId])

  useEffect(() => {
    if (!active) return
    const id = requestAnimationFrame(() => {
      fitRef.current?.fit()
      termRef.current?.focus()
    })
    return () => cancelAnimationFrame(id)
  }, [active])

  // Tulis pesan status ke terminal agar terlihat di riwayat.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    if (tab.status === 'error' || tab.status === 'disconnected') {
      term.write(`\r\n\x1b[2m[${tab.message ?? 'Terputus'}]\x1b[0m\r\n`)
    }
  }, [tab.status, tab.message])

  const ended = tab.status === 'error' || tab.status === 'disconnected'

  return (
    <div className="relative flex h-full flex-col" style={{ background: DARK_THEME.background }}>
      {tab.status === 'connecting' && (
        <div className="flex shrink-0 items-center gap-2 bg-amber-500/15 px-4 py-1.5 text-xs text-amber-200">
          <RotateCw className="size-3.5 animate-spin" />
          Menghubungkan ke {tab.title}…
        </div>
      )}
      {ended && (
        <div
          role="status"
          className={
            'flex shrink-0 items-center gap-3 px-4 py-1.5 text-xs ' +
            (tab.status === 'error'
              ? 'bg-red-500/15 text-red-200'
              : 'bg-neutral-500/20 text-neutral-200')
          }
        >
          <span className="font-medium">{tab.status === 'error' ? 'Gagal' : 'Disconnected'}</span>
          <span className="opacity-80">{tab.message}</span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-6 text-xs"
            onClick={() => closeSession(tab.id)}
          >
            <X />
            Tutup tab
          </Button>
        </div>
      )}
      <div ref={containerRef} data-session-id={tab.id} className="min-h-0 flex-1 p-2" />
    </div>
  )
}
