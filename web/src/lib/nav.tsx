'use client'
import NextLink from 'next/link'
import { usePathname, useRouter, useSearchParams as useNextParams } from 'next/navigation'
import { useCallback, useEffect, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { query } from './api'

export { usePathname }
type To = Omit<ComponentProps<typeof NextLink>, 'href'> & { to: string }
export const Link = ({ to, ...rest }: To) => <NextLink href={to} {...rest} />

/** A link that knows when its page is the open one. With "end", pages below it do not count. */
export function NavLink({ to, end, className = '', ...rest }: To & { end?: boolean }) {
  const at = usePathname()
  const on = at === to || (!end && at.startsWith(to + '/'))
  return <NextLink href={to} aria-current={on ? 'page' : undefined} className={(className + (on ? ' active' : '')).trim() || undefined} {...rest} />
}

export const useNavigate = () => { const router = useRouter(); return useCallback((to: string) => router.push(to), [router]) }

/** What stands after the ? in the address, and a way to change it. */
export function useSearchParams() {
  const params = useNextParams(), router = useRouter(), at = usePathname()
  const set = useCallback((to: Record<string, string>, how?: { replace?: boolean }) => router[how?.replace ? 'replace' : 'push'](at + query(to), { scroll: false }), [router, at])
  return [params, set] as const
}

/** Sends someone on to another page. */
export function Go({ to }: { to: string }) {
  const router = useRouter()
  useEffect(() => router.replace(to), [router, to])
  return null
}

/**
 * Draws its content only in the browser. The till and the office are made of what this computer keeps and what the
 * server answers, so there is nothing true to draw when the pages are built.
 */
export function InBrowser({ children }: { children: ReactNode }) {
  const here = useSyncExternalStore(() => () => {}, () => true, () => false)
  return here ? children : <div className="loading" />
}
