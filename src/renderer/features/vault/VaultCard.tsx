import type { ReactNode } from 'react'
import { LockKeyhole } from 'lucide-react'

export function VaultCard({
  title,
  description,
  wide = false,
  children
}: {
  title: string
  description: string
  wide?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-screen items-center justify-center bg-background p-6 text-foreground">
      <div
        className={`w-full ${wide ? 'max-w-md' : 'max-w-sm'} rounded-xl border bg-sidebar p-6 shadow-sm`}
      >
        <div className="mb-5 flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-accent">
            <LockKeyhole className="size-5" />
          </div>
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </div>
  )
}
