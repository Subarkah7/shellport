import type { ApiErrorCode } from '../../shared/account'

/** Error dari server sync (`status` 0 = tidak bisa menghubungi server). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | 'network',
    message: string,
    readonly body: Record<string, unknown> = {}
  ) {
    super(message)
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

const TIMEOUT_MS = 20_000

/** Klien HTTP JSON minimal untuk server sync. Tidak pernah mencatat body atau token. */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i)
  ) {}

  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    opts: { body?: unknown; token?: string; okStatuses?: number[] } = {}
  ): Promise<{ status: number; body: T }> {
    let res: Response
    try {
      res = await this.fetchImpl(this.baseUrl.replace(/\/+$/, '') + path, {
        method,
        headers: {
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {})
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
    } catch {
      throw new ApiError(
        0,
        'network',
        'Tidak bisa menghubungi server sync. Periksa koneksi internet.'
      )
    }
    const text = await res.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : undefined
    } catch {
      body = undefined
    }
    const ok = (res.status >= 200 && res.status < 300) || opts.okStatuses?.includes(res.status)
    if (!ok) {
      const b = (body ?? {}) as { error?: ApiErrorCode; message?: string }
      throw new ApiError(
        res.status,
        b.error ?? 'internal',
        typeof b.message === 'string' ? b.message : `Server sync membalas ${res.status}.`,
        (body ?? {}) as Record<string, unknown>
      )
    }
    return { status: res.status, body: body as T }
  }
}
