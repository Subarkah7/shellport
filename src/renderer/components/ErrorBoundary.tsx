import { Component, type ErrorInfo, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'

interface Props {
  children: ReactNode
  /** Nama area untuk pesan, mis. "tampilan ini". */
  area?: string
}

/** Kegagalan render di satu area tidak membuat seluruh aplikasi kosong. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[render]', error, info.componentStack)
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <TriangleAlert className="size-8 text-amber-500" />
        <p className="text-sm font-medium">
          Ada yang salah di {this.props.area ?? 'tampilan ini'}.
        </p>
        <p className="max-w-md text-xs text-muted-foreground">{this.state.error.message}</p>
        <Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>
          Coba lagi
        </Button>
      </div>
    )
  }
}
