'use client'
import type { ReactNode } from 'react'
import { InBrowser } from '@/lib/nav'
import Office from '@/office/Office'

export default function Layout({ children }: { children: ReactNode }) { return <InBrowser><Office>{children}</Office></InBrowser> }
