'use client'
import { useEffect, useSyncExternalStore } from 'react'

let newer = false
const hearing = new Set<() => void>()
const hear = (f: () => void) => { hearing.add(f); return () => { hearing.delete(f) } }

/** True once the server has a newer version than the one this page is running. */
export const useNewVersion = () => useSyncExternalStore(hear, () => newer, () => false)

/** Keeps a copy of the app on this device, so the till can be opened with no connection, and notices a new version. */
export function SaveForOffline() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    const worker = navigator.serviceWorker
    let saved: ServiceWorkerRegistration | undefined, last = Date.now()
    worker.register('/sw.js').then((r) => { saved = r }, () => console.warn('This browser could not save the app, so the till cannot be reloaded without a connection.'))
    // A new version is announced first and deletes the older copies after that. Once it is done, a page whose own version is gone is an old page.
    const changed = async () => {
      const now = worker.controller
      if (now?.state === 'activating') await new Promise((done) => now.addEventListener('statechange', done, { once: true }))
      const mine = document.querySelector<HTMLMetaElement>('meta[name=app-version]')?.content
      if (newer || !mine || (await caches.keys()).includes('sma-' + mine)) return
      newer = true
      hearing.forEach((f) => f())
    }
    const ask = () => { if (Date.now() - last < 30_000) return; last = Date.now(); saved?.update().catch(() => { /* no connection: asked again later */ }) }
    const timer = setInterval(ask, 3 * 60_000)
    worker.addEventListener('controllerchange', changed)
    window.addEventListener('focus', ask)
    return () => { clearInterval(timer); worker.removeEventListener('controllerchange', changed); window.removeEventListener('focus', ask) }
  }, [])
  return null
}
