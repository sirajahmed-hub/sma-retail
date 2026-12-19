import { useCallback, useEffect, useRef, useState } from 'react'

/** A "no" from the server, with a message that can be shown as it is. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}
/** The server could not be reached at all. */
export class Offline extends Error {
  constructor() { super('There is no connection to the server.') }
}

type Options = { method?: string; body?: unknown; timeout?: number; signal?: AbortSignal; anyTill?: boolean; /** The page asks this by itself. It does not count as someone being at work, so it never keeps a sign-in alive. */ auto?: boolean }

let asTill = ''
/** Which till this page is. It goes with every request, so a sale can only ever be recorded at the till that made it. */
export const actAsTill = (id: string) => { asTill = id }

export async function api<T = unknown>(path: string, { method, body, timeout = 20000, signal, anyTill, auto }: Options = {}): Promise<T> {
  const timer = AbortSignal.timeout(timeout)
  let r: Response
  try {
    r = await fetch('/api' + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { 'X-SMA-Request': '1', ...(asTill && !anyTill ? { 'X-SMA-Till': asTill } : {}), ...(auto ? { 'X-SMA-Auto': '1' } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timer]) : timer, credentials: 'same-origin', redirect: 'error',
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Offline()
  }
  if (r.status === 502 || r.status === 503 || r.status === 504) throw new Offline()
  if (r.status === 204) return undefined as T
  const data = await r.json().catch(() => null)
  if (!r.ok) {
    const e = new ApiError(r.status, data?.code ?? 'error', data?.title ?? 'Something went wrong. Please try again.')
    if (e.status === 401 && e.code === 'auth.required') window.dispatchEvent(new Event('sma-signed-out'))
    throw e
  }
  return data as T
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.')

export const query = (params: Record<string, string | number | boolean | null | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) q.set(k, String(v))
  const s = q.toString()
  return s ? '?' + s : ''
}

/** Loads a path and keeps showing the old answer while a new one is on its way. Pass null to wait. */
export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: path !== null })
  const [tick, setTick] = useState(0)
  const first = useRef(true), busy = useRef(false), quiet = useRef(false)
  useEffect(() => {
    const auto = quiet.current
    quiet.current = false
    if (path === null) { busy.current = false; set({ loading: false }); return }
    const stop = new AbortController()
    busy.current = true
    if (!auto) set((s) => ({ ...s, loading: true, error: undefined }))
    // Typing in a search box should not send a request for every letter.
    const wait = setTimeout(() => {
      api<T>(path, { signal: stop.signal, auto })
        .then((data) => { if (stop.signal.aborted) return; busy.current = false; set({ data, loading: false }) })
        .catch((e) => { if (stop.signal.aborted) return; busy.current = false; if (!auto) set((s) => ({ ...s, error: messageOf(e), loading: false })) })
    }, first.current || auto ? 0 : 160)
    first.current = false
    return () => { stop.abort(); clearTimeout(wait) }
  }, [path, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  /** The same, but nothing on the screen shows it, and a failure leaves what is there. False when an answer is already on its way. */
  const refresh = useCallback(() => { if (busy.current) return false; quiet.current = true; setTick((t) => t + 1); return true }, [])
  return { ...state, reload, refresh }
}
