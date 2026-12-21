import { useEffect, useState } from 'react'
import { Check, Copy, KeyRound, Lock, MoreHorizontal, Plus, Sparkles, Upload } from 'lucide-react'
import type { KeySummary, KeyUsage } from '@shared/keys'
import { ConfirmDialog, PromptDialog } from '@renderer/components/ConfirmDialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { cn } from '@renderer/lib/utils'
import { useHostsStore } from '@renderer/stores/hosts'
import { GenerateKeyDialog } from './GenerateKeyDialog'
import { ImportKeyDialog } from './ImportKeyDialog'

type DialogState =
  | { kind: 'none' }
  | { kind: 'import' }
  | { kind: 'generate' }
  | { kind: 'rename'; key: KeySummary }
  | { kind: 'delete'; key: KeySummary; usage: KeyUsage[] }

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export function KeychainView(): React.JSX.Element {
  // Daftar key disimpan di store host karena juga dipakai form host.
  const { keys, loaded, load } = useHostsStore()
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' })
  const [highlight, setHighlight] = useState<string | null>(null)
  const close = (): void => setDialog({ kind: 'none' })

  useEffect(() => {
    void load()
  }, [load])

  async function askDelete(key: KeySummary): Promise<void> {
    const usage = await window.api.keys.usage(key.id)
    setDialog({ kind: 'delete', key, usage })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <p className="text-sm text-muted-foreground">
          {keys.length} key · private key tidak pernah meninggalkan vault
        </p>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'import' })}>
            <Upload />
            Import
          </Button>
          <Button size="sm" onClick={() => setDialog({ kind: 'generate' })}>
            <Sparkles />
            Generate
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!loaded ? null : keys.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
            <KeyRound className="size-8" />
            <p>Belum ada SSH key.</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'import' })}>
                <Upload />
                Import key
              </Button>
              <Button size="sm" onClick={() => setDialog({ kind: 'generate' })}>
                <Plus />
                Generate key
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2" data-testid="key-list">
            {keys.map((k) => (
              <KeyRow
                key={k.id}
                keyItem={k}
                highlighted={highlight === k.id}
                onRename={() => setDialog({ kind: 'rename', key: k })}
                onDelete={() => void askDelete(k)}
              />
            ))}
          </div>
        )}
      </div>

      <ImportKeyDialog
        open={dialog.kind === 'import'}
        onOpenChange={(o) => !o && close()}
        onImported={() => void load()}
      />
      <GenerateKeyDialog
        open={dialog.kind === 'generate'}
        onOpenChange={(o) => !o && close()}
        onGenerated={(id) => {
          setHighlight(id)
          void load()
        }}
      />
      <PromptDialog
        open={dialog.kind === 'rename'}
        title="Ganti nama key"
        label="Label"
        initialValue={dialog.kind === 'rename' ? dialog.key.label : ''}
        onSubmit={async (label) => {
          if (dialog.kind !== 'rename') return
          await window.api.keys.rename(dialog.key.id, label)
          await load()
        }}
        onOpenChange={(o) => !o && close()}
      />
      <ConfirmDialog
        open={dialog.kind === 'delete'}
        title={
          dialog.kind === 'delete' && dialog.usage.length > 0
            ? 'Key ini masih dipakai'
            : 'Hapus key?'
        }
        description={
          dialog.kind === 'delete' ? (
            dialog.usage.length > 0 ? (
              <span data-testid="key-usage">
                <b>{dialog.key.label}</b> dipakai oleh {dialog.usage.length} host:{' '}
                <b>{dialog.usage.map((h) => h.label).join(', ')}</b>. Jika dihapus, host tersebut
                tidak punya key lagi dan tidak bisa connect sampai kamu memilih key lain.
              </span>
            ) : (
              <>
                Private key <b>{dialog.key.label}</b> akan dihapus permanen dari vault.
              </>
            )
          ) : null
        }
        confirmLabel={dialog.kind === 'delete' && dialog.usage.length > 0 ? 'Tetap hapus' : 'Hapus'}
        onConfirm={async () => {
          if (dialog.kind !== 'delete') return
          await window.api.keys.delete(dialog.key.id)
          await load()
        }}
        onOpenChange={(o) => !o && close()}
      />
    </div>
  )
}

function KeyRow({
  keyItem: k,
  highlighted,
  onRename,
  onDelete
}: {
  keyItem: KeySummary
  highlighted: boolean
  onRename: () => void
  onDelete: () => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)

  async function copyPublic(): Promise<void> {
    await navigator.clipboard.writeText(k.publicKey)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-key-id={k.id}
          className={cn(
            'flex items-center gap-3 rounded-lg border bg-sidebar p-3',
            highlighted && 'ring-2 ring-emerald-500/60'
          )}
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent">
            <KeyRound className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium">{k.label}</span>
              <Badge variant="secondary" className="px-1.5 text-[10px] uppercase">
                {k.type}
              </Badge>
              {k.hasPassphrase && (
                <span title="Key ber-passphrase" className="text-muted-foreground">
                  <Lock className="size-3" />
                </span>
              )}
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground" title={k.fingerprint}>
              {k.fingerprint}
            </div>
          </div>
          <div className="hidden text-right text-xs text-muted-foreground md:block">
            <div>{k.hostCount > 0 ? `${k.hostCount} host` : 'Belum dipakai'}</div>
            <div>{dateFmt.format(k.createdAt)}</div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void copyPublic()}
            aria-label={`Salin public key ${k.label}`}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? 'Tersalin' : 'Public key'}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Aksi lain"
            onClick={(e) => {
              // Buka menu konteks yang sama lewat tombol.
              e.currentTarget.dispatchEvent(
                new MouseEvent('contextmenu', {
                  bubbles: true,
                  clientX: e.clientX,
                  clientY: e.clientY
                })
              )
            }}
          >
            <MoreHorizontal />
          </Button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={() => void copyPublic()}>Salin public key</ContextMenuItem>
        <ContextMenuItem onSelect={onRename}>Ganti nama</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          Hapus
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
