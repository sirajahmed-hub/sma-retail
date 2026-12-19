import Link from 'next/link'
import { Door } from '@/lib/door'
import { InBrowser } from '@/lib/nav'

export default function NotFound() {
  return <InBrowser><Door title="There is no page here"><p className="muted">The address may be old, or have a typing mistake.</p><Link className="btn primary block" href="/">Go to Home</Link><a className="btn block" href="/till">Open the till</a></Door></InBrowser>
}
