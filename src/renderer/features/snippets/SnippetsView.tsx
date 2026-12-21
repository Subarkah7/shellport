import { useEffect, useMemo, useState } from 'react'
import { Pencil, Play, Plus, Search, SquareCode, Trash2 } from 'lucide-react'
import { searchSnippets, type SnippetSummary } from '@shared/snippets'
import { ConfirmDialog } from '@renderer/components/ConfirmDialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { useSessionsStore } from '@renderer/stores/sessions'
import { runSnippet, targetSession } from './run'
import { SnippetFormDialog } from './SnippetFormDialog'

type Dialog =
  | { kind: 'none' }
  | { kind: 'form'; snippet: SnippetSummary | null }
  | { kind: 'delete'; snippet: SnippetSummary }

export function SnippetsView(): React.JSX.Element {
  const { snippets, loaded, load } = useSnippetsStore()
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<Dialog>({ kind: 'none' })
  // Re-render saat sesi berubah agar tombol Jalankan aktif/nonaktif dengan benar.
  useSessionsStore((s) => s.sessions)
  const canRun = targetSession() !== null
  const visible = useMemo(() => searchSnippets(snippets, query), [snippets, query])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Cari snippet"
            placeholder="Cari snippet…"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="text-xs text-muted-foreground">
          {canRun
            ? 'Jalankan → dikirim ke sesi terminal aktif'
            : 'Buka sesi terminal untuk menjalankan snippet'}
        </span>
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => setDialog({ kind: 'form', snippet: null })}
        >
          <Plus />
          Snippet baru
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {loaded && snippets.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <SquareCode className="size-8" />
            <p>Belum ada snippet. Simpan perintah yang sering dipakai.</p>
            <Button size="sm" onClick={() => setDialog({ kind: 'form', snippet: null })}>
              <Plus />
              Snippet baru
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2" data-testid="snippet-list">
            {visible.map((s) => (
              <div
                key={s.id}
                data-snippet-id={s.id}
                className="flex items-center gap-3 rounded-lg border bg-sidebar p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{s.label}</span>
                    {s.tags.map((t) => (
                      <Badge key={t} variant="secondary" className="px-1.5 text-[10px]">
                        {t}
                      </Badge>
                    ))}
                  </div>
                  <code className="block truncate font-mono text-xs text-muted-foreground">
                    {s.command}
                  </code>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!canRun}
                  onClick={() => runSnippet(s)}
                  aria-label={`Jalankan ${s.label}`}
                >
                  <Play />
                  Jalankan
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Edit ${s.label}`}
                  onClick={() => setDialog({ kind: 'form', snippet: s })}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Hapus ${s.label}`}
                  onClick={() => setDialog({ kind: 'delete', snippet: s })}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <SnippetFormDialog
        open={dialog.kind === 'form'}
        snippet={dialog.kind === 'form' ? dialog.snippet : null}
        onOpenChange={(o) => !o && setDialog({ kind: 'none' })}
        onSaved={() => void load()}
      />
      <ConfirmDialog
        open={dialog.kind === 'delete'}
        title="Hapus snippet?"
        description={
          dialog.kind === 'delete' ? (
            <>
              Snippet <b>{dialog.snippet.label}</b> akan dihapus.
            </>
          ) : null
        }
        onConfirm={async () => {
          if (dialog.kind !== 'delete') return
          await window.api.snippets.delete(dialog.snippet.id)
          await load()
        }}
        onOpenChange={(o) => !o && setDialog({ kind: 'none' })}
      />
    </div>
  )
}
