import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import type { TerminalSettings } from '@shared/settings'
import { TERMINAL_THEME_PRESETS } from './themes'

export const SCROLLBACK_LINES = 10_000
const isMac = navigator.platform.toLowerCase().includes('mac')

/**
 * Instance xterm per sesi, hidup di luar React. Komponen pane hanya memindahkan elemen
 * `host` ke dalam container-nya, sehingga split/re-render tidak menghapus scrollback.
 */
export interface TerminalEntry {
  term: Terminal
  fit: FitAddon
  search: SearchAddon
  host: HTMLDivElement
  dispose: () => void
}

const entries = new Map<string, TerminalEntry>()
let current: TerminalSettings | null = null
let onFocusPane: ((sessionId: string) => void) | null = null

/** Tempat parkir elemen terminal saat tidak ada pane yang menampilkannya (tetap di DOM). */
function parking(): HTMLElement {
  let el = document.getElementById('terminal-parking')
  if (!el) {
    el = document.createElement('div')
    el.id = 'terminal-parking'
    el.setAttribute('aria-hidden', 'true')
    Object.assign(el.style, {
      position: 'fixed',
      left: '-10000px',
      top: '0',
      width: '800px',
      height: '600px',
      visibility: 'hidden'
    })
    document.body.appendChild(el)
  }
  return el
}

function themeOf(s: TerminalSettings): TerminalEntry['term']['options']['theme'] {
  return TERMINAL_THEME_PRESETS[s.theme].theme
}

export function setFocusHandler(handler: (sessionId: string) => void): void {
  onFocusPane = handler
}

export function getTerminal(sessionId: string): TerminalEntry | undefined {
  return entries.get(sessionId)
}

export function createTerminal(sessionId: string, settings: TerminalSettings): TerminalEntry {
  const existing = entries.get(sessionId)
  if (existing) return existing
  current = settings

  const host = document.createElement('div')
  host.className = 'terminal-host'
  host.dataset['sessionId'] = sessionId
  Object.assign(host.style, { width: '100%', height: '100%' })
  parking().appendChild(host)

  const term = new Terminal({
    scrollback: SCROLLBACK_LINES,
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
    allowProposedApi: true,
    macOptionIsMeta: true,
    theme: themeOf(settings)
  })
  const fit = new FitAddon()
  const search = new SearchAddon()
  term.loadAddon(fit)
  term.loadAddon(search)
  term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, '_blank')))
  const unicode = new Unicode11Addon()
  term.loadAddon(unicode)
  term.unicode.activeVersion = '11'
  term.open(host)
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => webgl.dispose())
    term.loadAddon(webgl)
  } catch {
    // WebGL tidak tersedia: renderer DOM bawaan.
  }

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true
    const mod = isMac ? e.metaKey : e.ctrlKey
    const key = e.key.toLowerCase()
    // Ctrl/Cmd+Shift+C / V. Di macOS Cmd+C/V juga ditangani menu Edit.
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

  const disposables = [
    term.onData((data) => window.api.session.write(sessionId, data)),
    term.onSelectionChange(() => {
      if (!current?.copyOnSelect) return
      const sel = term.getSelection()
      if (sel) void navigator.clipboard.writeText(sel)
    })
  ]
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  disposables.push(
    term.onResize(({ cols, rows }) => {
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => void window.api.session.resize(sessionId, cols, rows), 80)
    })
  )
  const onFocus = (): void => onFocusPane?.(sessionId)
  term.textarea?.addEventListener('focus', onFocus)

  const entry: TerminalEntry = {
    term,
    fit,
    search,
    host,
    dispose: () => {
      clearTimeout(resizeTimer)
      term.textarea?.removeEventListener('focus', onFocus)
      for (const d of disposables) d.dispose()
      term.dispose()
      host.remove()
      entries.delete(sessionId)
    }
  }
  entries.set(sessionId, entry)
  return entry
}

/** Tempelkan terminal ke container pane. */
export function attachTerminal(sessionId: string, container: HTMLElement): () => void {
  const entry = entries.get(sessionId)
  if (!entry) return () => {}
  container.appendChild(entry.host)
  safeFit(entry)
  return () => {
    // Kembalikan ke parkir hanya jika masih milik container ini (bisa sudah dipindah).
    if (entry.host.parentElement === container) parking().appendChild(entry.host)
  }
}

export function safeFit(entry: TerminalEntry): void {
  const el = entry.host
  if (el.offsetWidth > 0 && el.offsetHeight > 0) {
    try {
      entry.fit.fit()
    } catch {
      /* terminal sedang dibuang */
    }
  }
}

export function writeStatusLine(sessionId: string, message: string): void {
  entries.get(sessionId)?.term.write(`\r\n\x1b[2m[${message}]\x1b[0m\r\n`)
}

export function disposeTerminal(sessionId: string): void {
  entries.get(sessionId)?.dispose()
}

export function disposeAllTerminals(): void {
  for (const e of [...entries.values()]) e.dispose()
}

/** Terapkan settings ke semua terminal yang terbuka. */
export function applyTerminalSettings(settings: TerminalSettings): void {
  current = settings
  for (const entry of entries.values()) {
    const o = entry.term.options
    o.theme = themeOf(settings)
    o.fontFamily = settings.fontFamily
    o.fontSize = settings.fontSize
    o.cursorStyle = settings.cursorStyle
    o.cursorBlink = settings.cursorBlink
    safeFit(entry)
  }
}

export function terminalBackground(settings: TerminalSettings): string {
  return TERMINAL_THEME_PRESETS[settings.theme].theme.background ?? '#000'
}
