import { useRef } from 'react'
import type { PaneNode } from '@renderer/lib/panes'
import { cn } from '@renderer/lib/utils'
import { useSessionsStore, type TerminalTab } from '@renderer/stores/sessions'
import { TerminalPane } from './TerminalPane'

export function TabPanes({
  tab,
  visible
}: {
  tab: TerminalTab
  visible: boolean
}): React.JSX.Element {
  const multi = tab.root.type === 'split'
  return (
    <div className="flex h-full min-h-0" data-tab-content={tab.id}>
      <Node node={tab.root} tab={tab} visible={visible} multi={multi} />
    </div>
  )
}

function Node({
  node,
  tab,
  visible,
  multi
}: {
  node: PaneNode
  tab: TerminalTab
  visible: boolean
  multi: boolean
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const resizeSplit = useSessionsStore((s) => s.resizeSplit)

  if (node.type === 'leaf') {
    return (
      <div className="h-full min-h-0 w-full min-w-0">
        <TerminalPane
          sessionId={node.id}
          visible={visible}
          focused={tab.focused === node.id}
          showFocus={multi}
        />
      </div>
    )
  }

  const row = node.direction === 'row'

  function startDrag(e: React.PointerEvent): void {
    e.preventDefault()
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const move = (ev: PointerEvent): void => {
      const ratio = row
        ? (ev.clientX - rect.left) / rect.width
        : (ev.clientY - rect.top) / rect.height
      resizeSplit(tab.id, node.id, ratio)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      ref={containerRef}
      className={cn('flex h-full min-h-0 w-full min-w-0', row ? 'flex-row' : 'flex-col')}
      data-split={node.direction}
    >
      <div className="min-h-0 min-w-0" style={{ flex: `${node.ratio} 1 0` }}>
        <Node node={node.a} tab={tab} visible={visible} multi={multi} />
      </div>
      <div
        role="separator"
        aria-orientation={row ? 'vertical' : 'horizontal'}
        onPointerDown={startDrag}
        className={cn(
          'shrink-0 bg-border transition-colors hover:bg-sky-500/60',
          row ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
        )}
      />
      <div className="min-h-0 min-w-0" style={{ flex: `${1 - node.ratio} 1 0` }}>
        <Node node={node.b} tab={tab} visible={visible} multi={multi} />
      </div>
    </div>
  )
}
