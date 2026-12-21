import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderSync, Network, Play, Server, Sparkles, Square } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/utils'
import { useForwardsStore } from '@renderer/stores/forwards'
import { useHostsStore } from '@renderer/stores/hosts'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useUiStore, type Section } from '@renderer/stores/ui'
import { openSftp } from '@renderer/features/sftp/actions'
import { runSnippet } from '@renderer/features/snippets/run'
import { connectHost, splitFocused, withPassword } from '@renderer/features/terminal/connect'
import { usePalette } from './store'

interface Item {
  id: string
  group: string
  label: string
  hint?: string
  icon: React.ReactNode
  run: () => void
}

function goSection(section: Section): void {
  useUiStore.getState().setSection(section)
  useSessionsStore.getState().setActive('home')
}

function useItems(): Item[] {
  const hosts = useHostsStore((s) => s.hosts)
  const snippets = useSnippetsStore((s) => s.snippets)
  const forwards = useForwardsStore((s) => s.forwards)
  const hasTerminal = useSessionsStore((s) =>
    s.tabs.some((t) => t.kind === 'terminal' && t.id === s.active)
  )

  return useMemo(() => {
    const items: Item[] = []
    for (const s of snippets) {
      items.push({
        id: `snip-${s.id}`,
        group: 'Snippet',
        label: s.label,
        hint: s.command,
        icon: <Sparkles />,
        run: () => runSnippet(s)
      })
    }
    for (const h of hosts) {
      const addr = `${h.username}@${h.hostname}`
      items.push({
        id: `ssh-${h.id}`,
        group: 'Connect',
        label: h.label,
        hint: addr,
        icon: <Server />,
        run: () => connectHost(h)
      })
      items.push({
        id: `sftp-${h.id}`,
        group: 'SFTP',
        label: h.label,
        hint: addr,
        icon: <FolderSync />,
        run: () => openSftp(h)
      })
    }
    for (const f of forwards) {
      const running = f.status.state === 'active' || f.status.state === 'starting'
      items.push({
        id: `fw-${f.id}`,
        group: 'Tunnel',
        label: `${running ? 'Stop' : 'Start'} ${f.label}`,
        icon: running ? <Square /> : <Network />,
        run: () => {
          if (running) return void window.api.forwards.stop(f.id)
          const host = hosts.find((h) => h.id === f.hostId)
          if (host) withPassword(host, (pw) => void window.api.forwards.start(f.id, pw))
        }
      })
    }
    const actions: [string, () => void, boolean?][] = [
      ['Split ke kanan', () => void splitFocused('row'), hasTerminal],
      ['Split ke bawah', () => void splitFocused('column'), hasTerminal],
      ['Tampilkan/sembunyikan panel snippet', () => useSnippetsStore.getState().togglePanel()],
      ['Buka Hosts', () => goSection('hosts')],
      [
        'Import host (~/.ssh/config / CSV)',
        () => {
          goSection('hosts')
          useHostsStore.getState().setImportOpen(true)
        }
      ],
      ['Buka Keychain', () => goSection('keychain')],
      ['Buka Port Forwarding', () => goSection('forwarding')],
      ['Buka Snippets', () => goSection('snippets')],
      ['Buka Settings', () => goSection('settings')],
      ['Lock vault', () => void window.api.vault.lock()]
    ]
    for (const [label, run, enabled = true] of actions) {
      if (enabled) items.push({ id: `act-${label}`, group: 'Aksi', label, icon: <Play />, run })
    }
    return items
  }, [hosts, snippets, forwards, hasTerminal])
}

export function CommandPalette(): React.JSX.Element {
  const { open, setOpen } = usePalette()
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="top-[20%] translate-y-0 gap-0 p-0 sm:max-w-xl"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        {open && <PaletteBody onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function PaletteBody({ onDone }: { onDone: () => void }): React.JSX.Element {
  const items = useItems()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // Muat ulang tiap palette dibuka agar daftar tidak usang (data bisa berubah dari tempat lain).
    void useSnippetsStore.getState().load()
    void useForwardsStore.getState().load()
    void useHostsStore.getState().load()
  }, [])

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return items
    return items.filter((it) => {
      const hay = `${it.group} ${it.label} ${it.hint ?? ''}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [items, query])
  const active = Math.min(index, Math.max(0, filtered.length - 1))

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function choose(it: Item | undefined): void {
    if (!it) return
    onDone()
    // Jalankan setelah dialog tertutup agar fokus kembali ke tempat yang benar.
    requestAnimationFrame(it.run)
  }

  return (
    <div className="flex flex-col" data-testid="command-palette">
      <input
        autoFocus
        aria-label="Cari perintah"
        placeholder="Cari host, snippet, tunnel, atau aksi…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setIndex(Math.min(active + 1, filtered.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setIndex(Math.max(active - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            choose(filtered[active])
          }
        }}
        className="h-12 border-b bg-transparent px-4 text-sm outline-none"
      />
      <div ref={listRef} role="listbox" className="max-h-80 overflow-auto p-1">
        {filtered.length === 0 && (
          <p className="p-4 text-center text-sm text-muted-foreground">Tidak ada hasil</p>
        )}
        {filtered.map((it, i) => (
          <div
            key={it.id}
            role="option"
            aria-selected={i === active}
            data-palette-item={`${it.group}: ${it.label}`}
            onMouseMove={() => setIndex(i)}
            onClick={() => choose(it)}
            className={cn(
              'flex cursor-default items-center gap-3 rounded-md px-3 py-2 text-sm [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground',
              i === active && 'bg-accent'
            )}
          >
            {it.icon}
            <span className="w-16 shrink-0 text-xs text-muted-foreground">{it.group}</span>
            <span className="truncate">{it.label}</span>
            {it.hint && (
              <span className="ml-auto max-w-[45%] truncate font-mono text-xs text-muted-foreground">
                {it.hint}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
