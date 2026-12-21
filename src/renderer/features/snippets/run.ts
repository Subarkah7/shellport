import { create } from 'zustand'
import { extractVariables, fillVariables, type SnippetSummary } from '@shared/snippets'
import { getTerminal } from '@renderer/features/terminal/registry'
import { isTerminal, useSessionsStore } from '@renderer/stores/sessions'

interface RunState {
  /** Snippet yang menunggu nilai variabel. */
  pending: { snippet: SnippetSummary; sessionId: string; variables: string[] } | null
  error: string | null
  /** Nilai terakhir per variabel, agar tidak perlu mengetik ulang. */
  lastValues: Record<string, string>
  setError: (error: string | null) => void
}

export const useSnippetRun = create<RunState>()((set) => ({
  pending: null,
  error: null,
  lastValues: {},
  setError: (error) => set({ error })
}))

/** Pane terminal tujuan: pane fokus di tab aktif, atau tab terminal terakhir yang terbuka. */
export function targetSession(): { sessionId: string; tabId: string } | null {
  const { tabs, active, sessions } = useSessionsStore.getState()
  const terminals = tabs.filter(isTerminal)
  const tab = terminals.find((t) => t.id === active) ?? terminals[terminals.length - 1]
  if (!tab) return null
  const s = sessions[tab.focused]
  return s && s.status === 'connected' ? { sessionId: s.id, tabId: tab.id } : null
}

/** Jalankan snippet di sesi aktif; minta nilai variabel dulu bila ada `{{nama}}`. */
export function runSnippet(snippet: SnippetSummary): void {
  const target = targetSession()
  if (!target) {
    useSnippetRun.setState({
      error: 'Buka atau sambungkan sesi terminal dulu untuk menjalankan snippet.'
    })
    return
  }
  const variables = extractVariables(snippet.command)
  if (variables.length > 0) {
    useSnippetRun.setState({
      pending: { snippet, sessionId: target.sessionId, variables },
      error: null
    })
    return
  }
  send(target.sessionId, snippet.command)
}

export function submitVariables(values: Record<string, string>): void {
  const { pending, lastValues } = useSnippetRun.getState()
  if (!pending) return
  useSnippetRun.setState({ pending: null, lastValues: { ...lastValues, ...values } })
  send(pending.sessionId, fillVariables(pending.snippet.command, values))
}

export function cancelVariables(): void {
  useSnippetRun.setState({ pending: null })
}

/** Kirim sebagai paste (aman untuk multi-baris berkat bracketed paste), lalu Enter. */
function send(sessionId: string, command: string): void {
  const entry = getTerminal(sessionId)
  if (!entry) return
  const store = useSessionsStore.getState()
  const tab = store.tabs.filter(isTerminal).find((t) => t.focused === sessionId)
  if (tab) store.setActive(tab.id)
  entry.term.paste(command.replace(/\r?\n$/, ''))
  window.api.session.write(sessionId, '\r')
  requestAnimationFrame(() => entry.term.focus())
}
