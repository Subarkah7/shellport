import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import {
  ArrowUp,
  Eye,
  EyeOff,
  File,
  FileSymlink,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  RefreshCw,
  Server
} from 'lucide-react'
import type { FileEntry } from '@shared/sftp'
import { ConfirmDialog, PromptDialog } from '@renderer/components/ConfirmDialog'
import { Button } from '@renderer/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { formatBytes, formatDate, parentPath } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import { useSftpStore, type PanelSide } from '@renderer/stores/sftp'
import * as actions from './actions'

/** Data drag antar panel: path + sisi asal. */
const DRAG_TYPE = 'application/x-shellport-files'

type Dialog =
  | { kind: 'none' }
  | { kind: 'mkdir' }
  | { kind: 'rename'; entry: FileEntry }
  | { kind: 'delete'; entries: FileEntry[] }
  | { kind: 'overwrite'; from: PanelSide; paths: string[]; names: string[] }

export function FilePanel({
  sftpId,
  side
}: {
  sftpId: string
  side: PanelSide
}): React.JSX.Element | null {
  const panel = useSftpStore((s) => s.conns[sftpId]?.[side])
  const status = useSftpStore((s) => s.conns[sftpId]?.status)
  const remoteHome = useSftpStore((s) => s.conns[sftpId]?.remoteHome ?? '/')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog>({ kind: 'none' })
  const [opError, setOpError] = useState<string | null>(null)
  const [dropActive, setDropActive] = useState(false)
  const [pathDraft, setPathDraft] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const entries = useMemo(
    () => (panel ? panel.entries.filter((e) => panel.showHidden || !e.hidden) : []),
    [panel]
  )
  if (!panel) return null

  const sep = actions.sepOf(side)
  const otherSide: PanelSide = side === 'local' ? 'remote' : 'local'
  const remoteDown = side === 'remote' && status !== 'connected'
  const selectedEntries = entries.filter((e) => selected.has(e.path))
  const close = (): void => setDialog({ kind: 'none' })

  async function run(op: Promise<string | null>): Promise<void> {
    const err = await op
    setOpError(err)
  }

  function go(path: string): void {
    setSelected(new Set())
    setAnchor(null)
    setPathDraft(null)
    void actions.navigate(sftpId, side, path)
  }

  function open(entry: FileEntry): void {
    if (entry.isDirLike) go(entry.path)
    else requestTransfer(side, [entry.path])
  }

  /** Transfer dari panel `from` ke panel seberangnya; minta konfirmasi bila menimpa. */
  function requestTransfer(from: PanelSide, paths: string[]): void {
    const to: PanelSide = from === 'local' ? 'remote' : 'local'
    if (to === 'remote' && status !== 'connected') return
    const names = actions.conflicts(sftpId, to, paths, from)
    if (names.length > 0) setDialog({ kind: 'overwrite', from, paths, names })
    else void run(actions.transfer(sftpId, from, paths))
  }

  function click(e: React.MouseEvent, entry: FileEntry): void {
    listRef.current?.focus()
    const next = new Set(e.metaKey || e.ctrlKey ? selected : [])
    if (e.shiftKey && anchor) {
      const a = entries.findIndex((x) => x.path === anchor)
      const b = entries.findIndex((x) => x.path === entry.path)
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(entries[i]!.path)
    } else if ((e.metaKey || e.ctrlKey) && selected.has(entry.path)) {
      next.delete(entry.path)
    } else {
      next.add(entry.path)
      setAnchor(entry.path)
    }
    setSelected(next)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.target !== listRef.current) return
    const idx = entries.findIndex((x) => x.path === anchor)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next =
        entries[Math.max(0, Math.min(entries.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))]
      if (next) {
        setSelected(new Set([next.path]))
        setAnchor(next.path)
        document
          .querySelector(`[data-entry-path="${CSS.escape(next.path)}"]`)
          ?.scrollIntoView({ block: 'nearest' })
      }
    } else if (e.key === 'Enter' && selectedEntries.length === 1) {
      open(selectedEntries[0]!)
    } else if (e.key === 'Backspace' && !e.metaKey) {
      go(parentPath(panel!.cwd, sep))
    } else if (
      (e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey)) &&
      selectedEntries.length
    ) {
      setDialog({ kind: 'delete', entries: selectedEntries })
    } else if (e.key === 'F2' && selectedEntries.length === 1) {
      setDialog({ kind: 'rename', entry: selectedEntries[0]! })
    } else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      setSelected(new Set(entries.map((x) => x.path)))
    }
  }

  // ── Drag & drop ───────────────────────────────────────────────────────────

  function dragStart(e: DragEvent, entry: FileEntry): void {
    const paths = selected.has(entry.path) ? selectedEntries.map((x) => x.path) : [entry.path]
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ side, sftpId, paths }))
    e.dataTransfer.effectAllowed = 'copy'
  }

  function dragOver(e: DragEvent): void {
    const internal = e.dataTransfer.types.includes(DRAG_TYPE)
    const external = e.dataTransfer.types.includes('Files')
    // Dari OS hanya diterima di panel remote (upload).
    if (internal || (external && side === 'remote')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setDropActive(true)
    }
  }

  function drop(e: DragEvent): void {
    e.preventDefault()
    setDropActive(false)
    const raw = e.dataTransfer.getData(DRAG_TYPE)
    if (raw) {
      const data = JSON.parse(raw) as { side: PanelSide; sftpId: string; paths: string[] }
      if (data.sftpId === sftpId && data.side !== side) requestTransfer(data.side, data.paths)
      return
    }
    if (side === 'remote' && e.dataTransfer.files.length > 0) {
      const paths = [...e.dataTransfer.files]
        .map((f) => window.api.local.pathForFile(f))
        .filter(Boolean)
      if (paths.length) requestTransfer('local', paths)
    }
  }

  const transferLabel = side === 'local' ? 'Upload ke server' : 'Download ke lokal'

  return (
    <div
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col',
        dropActive && 'bg-sky-500/5 ring-2 ring-sky-500/60 ring-inset'
      )}
      data-panel={side}
      onDragOver={dragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropActive(false)
      }}
      onDrop={drop}
    >
      {/* Toolbar + path */}
      <div className="flex items-center gap-1 border-b px-2 py-1.5">
        <span className="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground uppercase">
          {side === 'local' ? <HardDrive className="size-3.5" /> : <Server className="size-3.5" />}
          {side === 'local' ? 'Lokal' : 'Remote'}
        </span>
        <IconButton
          label="Folder induk"
          onClick={() => go(parentPath(panel.cwd, sep))}
          disabled={remoteDown}
        >
          <ArrowUp />
        </IconButton>
        <input
          aria-label={`Path ${side}`}
          className="h-7 min-w-0 flex-1 rounded border bg-transparent px-2 font-mono text-xs outline-none focus:border-ring"
          value={pathDraft ?? panel.cwd}
          onChange={(e) => setPathDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && pathDraft) go(pathDraft.trim())
            if (e.key === 'Escape') setPathDraft(null)
          }}
          onBlur={() => setPathDraft(null)}
          disabled={remoteDown}
        />
        <IconButton
          label="Home"
          onClick={() =>
            side === 'local' ? void window.api.local.home().then(go) : go(remoteHome)
          }
          disabled={remoteDown}
        >
          <Home />
        </IconButton>
        <IconButton
          label={panel.showHidden ? 'Sembunyikan file tersembunyi' : 'Tampilkan file tersembunyi'}
          onClick={() =>
            useSftpStore.getState().patchPanel(sftpId, side, { showHidden: !panel.showHidden })
          }
        >
          {panel.showHidden ? <Eye /> : <EyeOff />}
        </IconButton>
        <IconButton
          label="Folder baru"
          onClick={() => setDialog({ kind: 'mkdir' })}
          disabled={remoteDown}
        >
          <FolderPlus />
        </IconButton>
        <IconButton
          label="Refresh"
          onClick={() => void actions.refresh(sftpId, side)}
          disabled={remoteDown}
        >
          <RefreshCw className={cn(panel.loading && 'animate-spin')} />
        </IconButton>
      </div>

      {(panel.error || opError) && (
        <div
          role="alert"
          className="flex items-center gap-2 bg-red-500/10 px-3 py-1 text-xs text-red-600 dark:text-red-300"
        >
          {opError ?? panel.error}
          {opError && (
            <button className="ml-auto underline" onClick={() => setOpError(null)}>
              tutup
            </button>
          )}
        </div>
      )}

      {/* Header kolom */}
      <div className="grid grid-cols-[minmax(0,1fr)_80px_150px_96px] gap-2 border-b px-3 py-1 text-[11px] font-medium text-muted-foreground">
        <span>Nama</span>
        <span className="text-right">Ukuran</span>
        <span>Diubah</span>
        <span>Izin</span>
      </div>

      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={listRef}
            tabIndex={0}
            role="listbox"
            aria-multiselectable
            aria-label={`File ${side}`}
            onKeyDown={onKeyDown}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSelected(new Set())
            }}
            className="min-h-0 flex-1 overflow-auto outline-none"
            data-testid={`entries-${side}`}
          >
            {entries.map((entry) => (
              <ContextMenu key={entry.path}>
                <ContextMenuTrigger asChild>
                  <div
                    role="option"
                    aria-selected={selected.has(entry.path)}
                    data-entry-path={entry.path}
                    data-entry-name={entry.name}
                    draggable
                    onDragStart={(e) => dragStart(e, entry)}
                    onClick={(e) => click(e, entry)}
                    onDoubleClick={() => open(entry)}
                    onContextMenu={() => {
                      if (!selected.has(entry.path)) {
                        setSelected(new Set([entry.path]))
                        setAnchor(entry.path)
                      }
                    }}
                    className={cn(
                      'grid cursor-default grid-cols-[minmax(0,1fr)_80px_150px_96px] items-center gap-2 px-3 py-[3px] text-sm',
                      selected.has(entry.path) ? 'bg-sky-500/20' : 'hover:bg-accent',
                      entry.hidden && 'opacity-60'
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <EntryIcon entry={entry} />
                      <span className="truncate">{entry.name}</span>
                    </span>
                    <span className="text-right text-xs text-muted-foreground tabular-nums">
                      {entry.isDirLike ? '—' : formatBytes(entry.size)}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {formatDate(entry.mtime)}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {entry.permissions}
                    </span>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-52">
                  {entry.isDirLike && selectedEntries.length <= 1 && (
                    <ContextMenuItem onSelect={() => go(entry.path)}>
                      Buka
                      <ContextMenuShortcut>↵</ContextMenuShortcut>
                    </ContextMenuItem>
                  )}
                  <ContextMenuItem
                    disabled={side === 'local' && status !== 'connected'}
                    onSelect={() =>
                      requestTransfer(
                        side,
                        selectedEntries.map((x) => x.path)
                      )
                    }
                  >
                    {transferLabel}
                    {selectedEntries.length > 1 && ` (${selectedEntries.length})`}
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={selectedEntries.length !== 1}
                    onSelect={() => setDialog({ kind: 'rename', entry })}
                  >
                    Ganti nama
                    <ContextMenuShortcut>F2</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    variant="destructive"
                    onSelect={() => setDialog({ kind: 'delete', entries: selectedEntries })}
                  >
                    {side === 'local' ? 'Pindah ke Trash' : 'Hapus'}
                    <ContextMenuShortcut>Del</ContextMenuShortcut>
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            ))}
            {!panel.loading && entries.length === 0 && !panel.error && (
              <p className="p-6 text-center text-xs text-muted-foreground">
                {side === 'remote'
                  ? 'Folder kosong — drop file di sini untuk upload'
                  : 'Folder kosong'}
              </p>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <ContextMenuItem onSelect={() => setDialog({ kind: 'mkdir' })}>
            Folder baru
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void actions.refresh(sftpId, side)}>
            Refresh
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <div className="border-t px-3 py-1 text-[11px] text-muted-foreground">
        {entries.length} item{selectedEntries.length > 0 && ` · ${selectedEntries.length} dipilih`}
        {selectedEntries.length > 0 &&
          ` · seret ke panel ${otherSide === 'remote' ? 'remote' : 'lokal'} untuk ${otherSide === 'remote' ? 'upload' : 'download'}`}
      </div>

      <PromptDialog
        open={dialog.kind === 'mkdir'}
        title="Folder baru"
        label={`Di ${panel.cwd}`}
        confirmLabel="Buat"
        onSubmit={(name) => run(actions.mkdir(sftpId, side, name))}
        onOpenChange={(o) => !o && close()}
      />
      <PromptDialog
        open={dialog.kind === 'rename'}
        title="Ganti nama"
        label="Nama baru"
        initialValue={dialog.kind === 'rename' ? dialog.entry.name : ''}
        onSubmit={(name) =>
          dialog.kind === 'rename' && name !== dialog.entry.name
            ? run(actions.rename(sftpId, side, dialog.entry.path, name))
            : undefined
        }
        onOpenChange={(o) => !o && close()}
      />
      <ConfirmDialog
        open={dialog.kind === 'delete'}
        title={side === 'local' ? 'Pindahkan ke Trash?' : 'Hapus permanen di server?'}
        description={
          dialog.kind === 'delete' ? (
            <span data-testid="delete-confirm">
              {describeNames(dialog.entries.map((x) => x.name))}{' '}
              {side === 'local'
                ? 'akan dipindahkan ke Trash.'
                : dialog.entries.some((x) => x.kind === 'dir')
                  ? 'akan dihapus permanen, termasuk seluruh isi folder.'
                  : 'akan dihapus permanen.'}
            </span>
          ) : null
        }
        confirmLabel={side === 'local' ? 'Pindahkan' : 'Hapus'}
        onConfirm={async () => {
          if (dialog.kind !== 'delete') return
          setSelected(new Set())
          await run(
            actions.remove(
              sftpId,
              side,
              dialog.entries.map((x) => x.path)
            )
          )
        }}
        onOpenChange={(o) => !o && close()}
      />
      <ConfirmDialog
        open={dialog.kind === 'overwrite'}
        title="Timpa file yang sudah ada?"
        description={
          dialog.kind === 'overwrite' ? (
            <>{describeNames(dialog.names)} sudah ada di tujuan dan akan ditimpa.</>
          ) : null
        }
        confirmLabel="Timpa"
        onConfirm={async () => {
          if (dialog.kind !== 'overwrite') return
          await run(actions.transfer(sftpId, dialog.from, dialog.paths))
        }}
        onOpenChange={(o) => !o && close()}
      />
    </div>
  )
}

function describeNames(names: string[]): React.ReactNode {
  if (names.length === 1) return <b>{names[0]}</b>
  return (
    <>
      <b>{names.length} item</b> ({names.slice(0, 3).join(', ')}
      {names.length > 3 ? ', …' : ''})
    </>
  )
}

function EntryIcon({ entry }: { entry: FileEntry }): React.JSX.Element {
  if (entry.isDirLike) return <Folder className="size-4 shrink-0 text-sky-500" />
  if (entry.kind === 'symlink')
    return <FileSymlink className="size-4 shrink-0 text-muted-foreground" />
  return <File className="size-4 shrink-0 text-muted-foreground" />
}

function IconButton({
  label,
  onClick,
  disabled,
  children
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-7"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </Button>
  )
}
