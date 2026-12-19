import type { CSSProperties, ReactNode } from 'react'
import { Link } from '../lib/nav'

const tones = { petrol: '#14807a', green: '#2f9e6e', amber: '#d98a00', red: '#d0473f', blue: '#3f7fd6', violet: '#7a6ff0' }

/** One figure with its icon. With a place to go, the whole tile is a link. */
export function Tile({ icon, tone, label, value, note, to, on, onClick }: { icon: ReactNode; tone: keyof typeof tones; label: string; value: string; note: ReactNode; to?: string; on?: boolean; onClick?: () => void }) {
  const look = { className: 'card tile' + (on ? ' on' : ''), style: { '--t': tones[tone] } as CSSProperties }
  const inside = <><i className="mark" aria-hidden>{icon}</i><div className="label">{label}</div><div className="value">{value}</div><div className="small muted">{note}</div></>
  return to ? <Link to={to} onClick={onClick} {...look}>{inside}</Link> : <div {...look}>{inside}</div>
}
