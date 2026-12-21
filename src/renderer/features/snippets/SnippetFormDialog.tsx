import { useState, type FormEvent } from 'react'
import { extractVariables, type SnippetSummary } from '@shared/snippets'
import { parseTags } from '@shared/hosts'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { Textarea } from '@renderer/components/ui/textarea'

export function SnippetFormDialog({
  open,
  snippet,
  onOpenChange,
  onSaved
}: {
  open: boolean
  snippet: SnippetSummary | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{snippet ? 'Edit snippet' : 'Snippet baru'}</DialogTitle>
          <DialogDescription>
            Pakai <code className="rounded bg-muted px-1">{'{{nama}}'}</code> untuk nilai yang
            ditanyakan saat snippet dijalankan.
          </DialogDescription>
        </DialogHeader>
        <SnippetForm snippet={snippet} onClose={() => onOpenChange(false)} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  )
}

function SnippetForm({
  snippet,
  onClose,
  onSaved
}: {
  snippet: SnippetSummary | null
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const [label, setLabel] = useState(snippet?.label ?? '')
  const [command, setCommand] = useState(snippet?.command ?? '')
  const [tags, setTags] = useState(snippet?.tags.join(', ') ?? '')
  const [error, setError] = useState<string | null>(null)
  const variables = extractVariables(command)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const res = await window.api.snippets.upsert({
      id: snippet?.id,
      label,
      command,
      tags: parseTags(tags)
    })
    if (!res.ok) return setError(res.error)
    onSaved()
    onClose()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="snippet-label">Label</Label>
        <Input
          id="snippet-label"
          autoFocus
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Lihat log container"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="snippet-command">Perintah</Label>
        <Textarea
          id="snippet-command"
          rows={5}
          spellCheck={false}
          className="font-mono text-xs"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="docker logs -f --tail {{lines}} {{container}}"
        />
        {variables.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
            data-testid="detected-vars"
          >
            Variabel:
            {variables.map((v) => (
              <Badge key={v} variant="secondary" className="font-mono text-[10px]">
                {v}
              </Badge>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="snippet-tags">Tag (pisahkan dengan koma)</Label>
        <Input
          id="snippet-tags"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="docker, ops"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Batal
        </Button>
        <Button type="submit">Simpan</Button>
      </DialogFooter>
    </form>
  )
}
