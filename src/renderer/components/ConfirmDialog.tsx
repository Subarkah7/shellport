import { useState, type FormEvent, type ReactNode } from 'react'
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

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Hapus',
  destructive = true,
  onConfirm,
  onOpenChange
}: {
  open: boolean
  title: string
  description: ReactNode
  confirmLabel?: string
  destructive?: boolean
  onConfirm: () => void | Promise<void>
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={async () => {
              await onConfirm()
              onOpenChange(false)
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PromptDialog({
  open,
  title,
  label,
  initialValue = '',
  confirmLabel = 'Simpan',
  onSubmit,
  onOpenChange
}: {
  open: boolean
  title: string
  label: string
  initialValue?: string
  confirmLabel?: string
  onSubmit: (value: string) => void | Promise<void>
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        <PromptForm
          label={label}
          initialValue={initialValue}
          confirmLabel={confirmLabel}
          onSubmit={onSubmit}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function PromptForm({
  label,
  initialValue,
  confirmLabel,
  onSubmit,
  onClose
}: {
  label: string
  initialValue: string
  confirmLabel: string
  onSubmit: (value: string) => void | Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const [value, setValue] = useState(initialValue)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!value.trim()) return
    await onSubmit(value.trim())
    onClose()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Input
        autoFocus
        aria-label={label}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={60}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Batal
        </Button>
        <Button type="submit" disabled={!value.trim()}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}
