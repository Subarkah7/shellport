import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { getTerminal } from './registry'

const DECORATIONS = {
  matchBackground: '#ffd33d55',
  activeMatchBackground: '#ff9f1c',
  matchOverviewRuler: '#ffd33d',
  activeMatchColorOverviewRuler: '#ff9f1c'
}

export function SearchBar({
  sessionId,
  onClose
}: {
  sessionId: string
  onClose: () => void
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<{ index: number; count: number } | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    const entry = getTerminal(sessionId)
    const sub = entry?.search.onDidChangeResults((r) =>
      setResult({ index: r.resultIndex, count: r.resultCount })
    )
    return () => {
      sub?.dispose()
      entry?.search.clearDecorations()
    }
  }, [sessionId])

  function find(direction: 'next' | 'prev', incremental = false): void {
    const search = getTerminal(sessionId)?.search
    if (!search || !query) {
      setResult(null)
      search?.clearDecorations()
      return
    }
    const opts = { decorations: DECORATIONS, incremental }
    if (direction === 'next') search.findNext(query, opts)
    else search.findPrevious(query, opts)
  }

  function close(): void {
    onClose()
    // Fokus dikembalikan setelah event keyboard selesai diproses.
    requestAnimationFrame(() => getTerminal(sessionId)?.term.focus())
  }

  return (
    <div
      role="search"
      className="absolute top-2 right-4 z-20 flex items-center gap-1 rounded-md border bg-background/95 p-1 shadow-lg backdrop-blur"
    >
      <input
        ref={inputRef}
        aria-label="Cari di terminal"
        placeholder="Cari…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          // Cari saat mengetik (incremental) dari posisi sekarang.
          const search = getTerminal(sessionId)?.search
          if (!e.target.value) {
            search?.clearDecorations()
            setResult(null)
          } else {
            search?.findNext(e.target.value, { decorations: DECORATIONS, incremental: true })
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') find(e.shiftKey ? 'prev' : 'next')
          if (e.key === 'Escape') {
            // Jangan biarkan Escape "bocor" ke terminal: ESC nyasar membuat shell salah
            // membaca input berikutnya (mis. penanda bracketed paste).
            e.preventDefault()
            e.stopPropagation()
            setTimeout(close, 0)
          }
        }}
        className="h-7 w-48 bg-transparent px-2 text-sm outline-none"
      />
      <span
        className="min-w-12 text-center text-xs text-muted-foreground tabular-nums"
        data-testid="search-count"
      >
        {query ? (result && result.count > 0 ? `${result.index + 1}/${result.count}` : '0') : ''}
      </span>
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        aria-label="Sebelumnya"
        onClick={() => find('prev')}
      >
        <ChevronUp />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        aria-label="Berikutnya"
        onClick={() => find('next')}
      >
        <ChevronDown />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        aria-label="Tutup pencarian"
        onClick={close}
      >
        <X />
      </Button>
    </div>
  )
}
