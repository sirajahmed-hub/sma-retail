import '../styles.css'
import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { SaveForOffline } from '@/lib/offline'
import { Toasts } from '@/lib/ui'

export const metadata: Metadata = { title: 'SMA Retail V2', icons: '/icon.svg', manifest: '/app.webmanifest' }
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: [{ media: '(prefers-color-scheme: light)', color: '#eaeaee' }, { media: '(prefers-color-scheme: dark)', color: '#26262a' }] }

export default function Page({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script src="/theme.js" /></head>
      <body><div id="root"><Toasts>{children}</Toasts></div><SaveForOffline /></body>
    </html>
  )
}
