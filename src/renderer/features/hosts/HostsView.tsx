import { useEffect, useMemo, useState, type DragEvent } from 'react'
import {
  Folder,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  List,
  Plus,
  Search,
  Server,
  Inbox,
  Layers,
  Download
} from 'lucide-react'
import { searchHosts, type GroupSummary, type HostSummary } from '@shared/hosts'
import { ConfirmDialog, PromptDialog } from '@renderer/components/ConfirmDialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/utils'
import { useHostsStore, type GroupFilter } from '@renderer/stores/hosts'
import { connectHost } from '@renderer/features/terminal/connect'
import { openSftp } from '@renderer/features/sftp/actions'
import { HostFormDialog } from './HostFormDialog'
import { ImportHostsDialog } from './ImportHostsDialog'

const DRAG_TYPE = 'application/x-shellport-host'

type DialogState =
  | { kind: 'none' }
  | { kind: 'host-form'; host: HostSummary | null }
  | { kind: 'host-delete'; host: HostSummary }
  | { kind: 'group-create' }
  | { kind: 'group-rename'; group: GroupSummary }
  | { kind: 'group-delete'; group: GroupSummary }

export function HostsView(): React.JSX.Element {
  const {
    hosts,
    groups,
    loaded,
    groupFilter,
    query,
    view,
    load,
    setQuery,
    setView,
    importOpen,
    setImportOpen
  } = useHostsStore()
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' })
  const close = (): void => setDialog({ kind: 'none' })

  useEffect(() => {
    void load()
  }, [load])

  const visible = useMemo(() => {
    const inGroup =
      groupFilter === 'all'
        ? hosts
        : groupFilter === 'ungrouped'
          ? hosts.filter((h) => h.groupId === null)
          : hosts.filter((h) => h.groupId === groupFilter)
    return searchHosts(inGroup, query)
  }, [hosts, groupFilter, query])

  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const currentGroupId = groupFilter !== 'all' && groupFilter !== 'ungrouped' ? groupFilter : null

  async function duplicate(host: HostSummary): Promise<void> {
    await window.api.hosts.duplicate(host.id)
    await load()
  }

  return (
    <div className="flex h-full min-h-0">
      <GroupsPane
        onCreate={() => setDialog({ kind: 'group-create' })}
        onRename={(group) => setDialog({ kind: 'group-rename', group })}
        onDelete={(group) => setDialog({ kind: 'group-delete', group })}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <div className="relative max-w-sm flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Cari host"
              placeholder="Cari label, hostname, tag…"
              className="pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant={view === 'grid' ? 'secondary' : 'ghost'}
              size="icon"
              aria-label="Tampilan grid"
              aria-pressed={view === 'grid'}
              onClick={() => setView('grid')}
            >
              <LayoutGrid />
            </Button>
            <Button
              variant={view === 'list' ? 'secondary' : 'ghost'}
              size="icon"
              aria-label="Tampilan list"
              aria-pressed={view === 'list'}
              onClick={() => setView('list')}
            >
              <List />
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <Download />
              Import
            </Button>
            <Button size="sm" onClick={() => setDialog({ kind: 'host-form', host: null })}>
              <Plus />
              Host baru
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          {!loaded ? null : visible.length === 0 ? (
            <EmptyState
              hasHosts={hosts.length > 0}
              onCreate={() => setDialog({ kind: 'host-form', host: null })}
              onImport={() => setImportOpen(true)}
            />
          ) : (
            <div
              data-testid="host-collection"
              className={cn(
                view === 'grid'
                  ? 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3'
                  : 'flex flex-col divide-y rounded-lg border'
              )}
            >
              {visible.map((host) => (
                <HostItem
                  key={host.id}
                  host={host}
                  view={view}
                  group={host.groupId ? groupById.get(host.groupId) : undefined}
                  onEdit={() => setDialog({ kind: 'host-form', host })}
                  onDuplicate={() => void duplicate(host)}
                  onDelete={() => setDialog({ kind: 'host-delete', host })}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <ImportHostsDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => void load()}
      />
      <HostFormDialog
        open={dialog.kind === 'host-form'}
        host={dialog.kind === 'host-form' ? dialog.host : null}
        defaultGroupId={currentGroupId}
        onOpenChange={(o) => !o && close()}
        onSaved={() => void load()}
      />
      <ConfirmDialog
        open={dialog.kind === 'host-delete'}
        title="Hapus host?"
        description={
          dialog.kind === 'host-delete' ? (
            <>
              Host <b>{dialog.host.label}</b> beserta password tersimpannya akan dihapus.
            </>
          ) : null
        }
        onConfirm={async () => {
          if (dialog.kind !== 'host-delete') return
          await window.api.hosts.delete(dialog.host.id)
          await load()
        }}
        onOpenChange={(o) => !o && close()}
      />
      <PromptDialog
        open={dialog.kind === 'group-create'}
        title="Grup baru"
        label="Nama grup"
        confirmLabel="Buat"
        onSubmit={async (name) => {
          const group = await window.api.groups.create(name)
          await load()
          useHostsStore.getState().setGroupFilter(group.id)
        }}
        onOpenChange={(o) => !o && close()}
      />
      <PromptDialog
        open={dialog.kind === 'group-rename'}
        title="Ganti nama grup"
        label="Nama grup"
        initialValue={dialog.kind === 'group-rename' ? dialog.group.name : ''}
        onSubmit={async (name) => {
          if (dialog.kind !== 'group-rename') return
          await window.api.groups.rename(dialog.group.id, name)
          await load()
        }}
        onOpenChange={(o) => !o && close()}
      />
      <ConfirmDialog
        open={dialog.kind === 'group-delete'}
        title="Hapus grup?"
        description={
          dialog.kind === 'group-delete' ? (
            <>
              Grup <b>{dialog.group.name}</b> dihapus.{' '}
              {dialog.group.hostCount > 0
                ? `${dialog.group.hostCount} host di dalamnya dipindah ke Ungrouped.`
                : 'Grup ini kosong.'}
            </>
          ) : null
        }
        onConfirm={async () => {
          if (dialog.kind !== 'group-delete') return
          await window.api.groups.delete(dialog.group.id)
          await load()
        }}
        onOpenChange={(o) => !o && close()}
      />
    </div>
  )
}

function GroupsPane({
  onCreate,
  onRename,
  onDelete
}: {
  onCreate: () => void
  onRename: (g: GroupSummary) => void
  onDelete: (g: GroupSummary) => void
}): React.JSX.Element {
  const { hosts, groups, groupFilter, setGroupFilter } = useHostsStore()
  const ungroupedCount = hosts.filter((h) => h.groupId === null).length

  return (
    <div className="flex w-52 shrink-0 flex-col border-r">
      <div className="flex items-center justify-between px-3 pt-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Grup
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Grup baru"
          onClick={onCreate}
        >
          <FolderPlus className="size-3.5" />
        </Button>
      </div>
      <div className="flex flex-1 flex-col gap-0.5 overflow-auto p-2 pt-0">
        <GroupRow
          filter="all"
          active={groupFilter === 'all'}
          icon={<Layers className="size-4" />}
          label="Semua host"
          count={hosts.length}
          onSelect={setGroupFilter}
        />
        <GroupRow
          filter="ungrouped"
          active={groupFilter === 'ungrouped'}
          icon={<Inbox className="size-4" />}
          label="Ungrouped"
          count={ungroupedCount}
          onSelect={setGroupFilter}
          dropTarget={null}
        />
        {groups.map((g) => (
          <ContextMenu key={g.id}>
            <ContextMenuTrigger asChild>
              <div>
                <GroupRow
                  filter={g.id}
                  active={groupFilter === g.id}
                  icon={
                    groupFilter === g.id ? (
                      <FolderOpen className="size-4" style={{ color: g.color ?? undefined }} />
                    ) : (
                      <Folder className="size-4" style={{ color: g.color ?? undefined }} />
                    )
                  }
                  label={g.name}
                  count={g.hostCount}
                  onSelect={setGroupFilter}
                  dropTarget={g.id}
                />
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onSelect={() => onRename(g)}>Ganti nama</ContextMenuItem>
              <ContextMenuItem variant="destructive" onSelect={() => onDelete(g)}>
                Hapus grup
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ))}
      </div>
    </div>
  )
}

function GroupRow({
  filter,
  active,
  icon,
  label,
  count,
  onSelect,
  dropTarget
}: {
  filter: GroupFilter
  active: boolean
  icon: React.ReactNode
  label: string
  count: number
  onSelect: (f: GroupFilter) => void
  /** undefined = bukan target drop; null = Ungrouped; string = id grup */
  dropTarget?: string | null
}): React.JSX.Element {
  const load = useHostsStore((s) => s.load)
  const [over, setOver] = useState(false)
  const droppable = dropTarget !== undefined

  const dropProps = droppable
    ? {
        onDragOver: (e: DragEvent) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setOver(true)
        },
        onDragLeave: () => setOver(false),
        onDrop: async (e: DragEvent) => {
          e.preventDefault()
          setOver(false)
          const hostId = e.dataTransfer.getData(DRAG_TYPE)
          if (!hostId) return
          await window.api.hosts.move(hostId, dropTarget ?? null)
          await load()
        }
      }
    : {}

  return (
    <button
      data-group={filter}
      onClick={() => onSelect(filter)}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        active && 'bg-accent font-medium text-accent-foreground',
        over && 'ring-2 ring-ring'
      )}
      {...dropProps}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-xs tabular-nums">{count}</span>
    </button>
  )
}

function HostItem({
  host,
  view,
  group,
  onEdit,
  onDuplicate,
  onDelete
}: {
  host: HostSummary
  view: 'grid' | 'list'
  group: GroupSummary | undefined
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
}): React.JSX.Element {
  const jumpLabel = useHostsStore((s) =>
    host.jumpHostId ? s.hosts.find((h) => h.id === host.jumpHostId)?.label : undefined
  )
  const address = `${host.username}@${host.hostname}${host.port !== 22 ? `:${host.port}` : ''}${jumpLabel ? ` · via ${jumpLabel}` : ''}`
  const avatar = (
    <div
      className="flex size-9 shrink-0 items-center justify-center rounded-md text-white"
      style={{ backgroundColor: host.color ?? 'var(--muted-foreground)' }}
    >
      <Server className="size-4" />
    </div>
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          draggable
          data-host-id={host.id}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, host.id)
            e.dataTransfer.effectAllowed = 'move'
          }}
          tabIndex={0}
          onDoubleClick={() => connectHost(host)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') connectHost(host)
          }}
          className={cn(
            'flex cursor-default items-center gap-3 outline-none focus-visible:ring-2 focus-visible:ring-ring',
            view === 'grid'
              ? 'rounded-lg border bg-sidebar p-3 hover:bg-accent'
              : 'px-3 py-2 hover:bg-accent'
          )}
        >
          {avatar}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{host.label}</div>
            <div className="truncate text-xs text-muted-foreground">{address}</div>
          </div>
          {view === 'list' && group && (
            <span className="hidden text-xs text-muted-foreground md:inline">{group.name}</span>
          )}
          {host.tags.length > 0 && (
            <div className={cn('flex gap-1', view === 'grid' && 'hidden xl:flex')}>
              {host.tags.slice(0, view === 'grid' ? 2 : 4).map((t) => (
                <Badge key={t} variant="secondary" className="px-1.5 text-[10px]">
                  {t}
                </Badge>
              ))}
            </div>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={() => connectHost(host)}>
          Connect
          <ContextMenuShortcut>↵</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onEdit}>Edit</ContextMenuItem>
        <ContextMenuItem onSelect={onDuplicate}>Duplicate</ContextMenuItem>
        <ContextMenuItem onSelect={() => openSftp(host)}>Open SFTP</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function EmptyState({
  hasHosts,
  onCreate,
  onImport
}: {
  hasHosts: boolean
  onCreate: () => void
  onImport: () => void
}): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
      <Server className="size-8" />
      {hasHosts ? (
        <p>Tidak ada host yang cocok.</p>
      ) : (
        <>
          <p>Belum ada host. Tambahkan server pertamamu.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={onImport}>
              <Download />
              Import dari ~/.ssh/config
            </Button>
            <Button size="sm" onClick={onCreate}>
              <Plus />
              Host baru
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
