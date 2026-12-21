import { useEffect, useMemo, useState } from 'react'
import { Play, X } from 'lucide-react'
import { searchSnippets } from '@shared/snippets'
import { Button } from '@renderer/components/ui/button'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { runSnippet } from './run'

/** Panel samping di tab terminal: klik snippet untuk menjalankannya di pane yang fokus. */
export function SnippetsPanel(): React.JSX.Element {
  const { snippets, loaded, load, togglePanel } = useSnippetsStore()
  // Muat ulang tiap panel dibuka.
  const [query, setQuery] = useState('')
  const visible = useMemo(() => searchSnippets(snippets, query), [snippets, query])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <aside className="flex w-64 shrink-0 flex-col border-l bg-sidebar" data-testid="snippets-panel">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Snippets
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="ml-auto size-6"
          aria-label="Tutup panel snippet"
          onClick={togglePanel}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      <div className="p-2">
        <input
          aria-label="Cari di panel snippet"
          placeholder="Cari…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-7 w-full rounded border bg-transparent px-2 text-xs outline-none focus:border-ring"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
        {visible.map((s) => (
          <button
            key={s.id}
            data-panel-snippet={s.label}
            onClick={() => runSnippet(s)}
            className="group mb-1 flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-accent"
            title={s.command}
          >
            <span className="flex items-center gap-1 text-sm">
              <Play className="size-3 opacity-0 group-hover:opacity-70" />
              {s.label}
            </span>
            <code className="truncate font-mono text-[11px] text-muted-foreground">
              {s.command}
            </code>
          </button>
        ))}
        {loaded && snippets.length === 0 && (
          <p className="p-2 text-xs text-muted-foreground">
            Belum ada snippet. Tambahkan di menu Snippets.
          </p>
        )}
      </div>
    </aside>
  )
}
