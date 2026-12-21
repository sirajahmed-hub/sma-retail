import type { CSSProperties, ReactNode } from 'react'
import { Link } from '../lib/nav'

const tones = { plain: 'var(--ink-3)', green: 'var(--green-ink)', amber: 'var(--amber-ink)', red: 'var(--red-ink)', blue: 'var(--accent-ink)' }

/** One figure with its icon. The icon has a colour only where the colour says something, such as red for nothing left. With a place to go, the whole tile is a link. */
export function Tile({ icon, tone, label, value, note, to, on, onClick }: { icon: ReactNode; tone: keyof typeof tones; label: string; value: string; note: ReactNode; to?: string; on?: boolean; onClick?: () => void }) {
  const look = { className: 'card tile' + (on ? ' on' : ''), style: { '--t': tones[tone] } as CSSProperties }
  const inside = <><i className="mark" aria-hidden>{icon}</i><div className="label">{label}</div><div className="value">{value}</div><div className="small muted">{note}</div></>
  return to ? <Link to={to} onClick={onClick} {...look}>{inside}</Link> : <div {...look}>{inside}</div>
}
