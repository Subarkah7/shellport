import { useState, type FormEvent } from 'react'
import { fillVariables } from '@shared/snippets'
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
import { cancelVariables, submitVariables, useSnippetRun } from './run'

/** Dialog global: isi variabel `{{nama}}` sebelum snippet dikirim ke terminal. */
export function RunSnippetDialog(): React.JSX.Element {
  const pending = useSnippetRun((s) => s.pending)
  return (
    <Dialog open={!!pending} onOpenChange={(o) => !o && cancelVariables()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Jalankan “{pending?.snippet.label}”</DialogTitle>
          <DialogDescription>
            Isi nilai variabel. Perintah dikirim ke sesi terminal aktif.
          </DialogDescription>
        </DialogHeader>
        {pending && <VariablesForm key={pending.snippet.id} />}
      </DialogContent>
    </Dialog>
  )
}

function VariablesForm(): React.JSX.Element | null {
  const { pending, lastValues } = useSnippetRun()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((pending?.variables ?? []).map((v) => [v, lastValues[v] ?? '']))
  )
  if (!pending) return null

  function submit(e: FormEvent): void {
    e.preventDefault()
    submitVariables(values)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {pending.variables.map((name, i) => (
        <div key={name} className="flex flex-col gap-2">
          <Label htmlFor={`var-${name}`} className="font-mono">
            {name}
          </Label>
          <Input
            id={`var-${name}`}
            autoFocus={i === 0}
            value={values[name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
          />
        </div>
      ))}
      <pre
        className="max-h-32 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
        data-testid="snippet-preview"
      >
        {fillVariables(pending.snippet.command, values)}
      </pre>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={cancelVariables}>
          Batal
        </Button>
        <Button type="submit">Jalankan</Button>
      </DialogFooter>
    </form>
  )
}
