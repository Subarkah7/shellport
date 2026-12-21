import { useState, type FormEvent } from 'react'
import type { HostSummary } from '@shared/hosts'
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
import { useSessionsStore } from '@renderer/stores/sessions'
import { usePasswordPrompt } from './connect'

export function PasswordPromptDialog(): React.JSX.Element {
  const { host, dismiss } = usePasswordPrompt()
  return (
    <Dialog open={!!host} onOpenChange={(open) => !open && dismiss()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Password untuk {host?.label}</DialogTitle>
          <DialogDescription>
            {host ? `${host.username}@${host.hostname}` : ''} — password tidak disimpan.
          </DialogDescription>
        </DialogHeader>
        {host && <PasswordForm host={host} onDone={dismiss} />}
      </DialogContent>
    </Dialog>
  )
}

function PasswordForm({
  host,
  onDone
}: {
  host: HostSummary
  onDone: () => void
}): React.JSX.Element {
  const [password, setPassword] = useState('')

  function submit(e: FormEvent): void {
    e.preventDefault()
    if (!password) return
    useSessionsStore.getState().openSession(host, password)
    onDone()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Input
        type="password"
        autoFocus
        aria-label="Password"
        autoComplete="off"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Batal
        </Button>
        <Button type="submit" disabled={!password}>
          Connect
        </Button>
      </DialogFooter>
    </form>
  )
}
