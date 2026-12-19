'use client'
import { useEffect, useState, type ReactNode } from 'react'

/** The shop drawn beside every sign-in form. Decoration only. */
function Shopfront() {
  const goods = ['#c24d4d', '#5a7fd6', '#2f9e6e', '#d9822b', '#7a6ff0', '#b0569b', '#2b8fb8']
  return (
    <svg className="shopfront" viewBox="0 0 400 262" aria-hidden>
      <circle cx="322" cy="62" r="40" fill="#ffd166" opacity=".95" />
      <g fill="#fff" opacity=".16"><circle cx="66" cy="56" r="20" /><circle cx="92" cy="50" r="26" /><circle cx="120" cy="58" r="18" /><rect x="62" y="56" width="62" height="20" rx="10" /></g>
      <ellipse cx="200" cy="242" rx="184" ry="13" fill="#06302f" opacity=".25" />
      <rect x="62" y="66" width="276" height="174" rx="10" fill="#fff8ea" />
      <rect x="134" y="40" width="132" height="34" rx="9" fill="#ffb621" /><rect x="152" y="54" width="96" height="6" rx="3" fill="#7a4d00" opacity=".55" />
      {Array.from({ length: 8 }, (_, i) => <path key={i} d={`M${48 + i * 38} 82h38v24a19 19 0 0 1-38 0z`} fill={i % 2 ? '#fff' : '#ef6f5e'} />)}
      <rect x="48" y="78" width="304" height="8" rx="4" fill="#c9503f" />
      <rect x="82" y="138" width="150" height="80" rx="7" fill="#cdebe8" />
      <rect x="82" y="174" width="150" height="5" fill="#fff" /><rect x="82" y="213" width="150" height="5" fill="#fff" />
      {goods.map((c, i) => <rect key={c} x={91 + i * 19.5} y={152 + (i % 3) * 4} width="14" height={22 - (i % 3) * 4} rx="3" fill={c} />)}
      {[...goods].reverse().map((c, i) => <g key={c} fill={c}><rect x={92 + i * 19.5} y="194" width="12" height="19" rx="4" /><rect x={95.5 + i * 19.5} y="188" width="5" height="8" rx="2" /></g>)}
      <rect x="252" y="138" width="64" height="102" rx="7" fill="#1d7672" /><rect x="261" y="148" width="46" height="50" rx="5" fill="#bfe6e2" /><circle cx="305" cy="212" r="4" fill="#ffb621" />
      <g><path d="M38 214q-14-24-3-40 12 12 9 40zM44 214q0-30 15-38 5 20-9 38z" fill="#57b98a" /><path d="M28 212h30l-4 28H32z" fill="#d9822b" /></g>
      <g><path d="M334 196h44l-4 42a4 4 0 0 1-4 3h-28a4 4 0 0 1-4-3z" fill="#ffc24a" /><path d="M346 202v-9a10 10 0 0 1 20 0v9" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" /></g>
    </svg>
  )
}

function Now({ zone }: { zone?: string }) {
  const [at, set] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => set(new Date()), 5000); return () => clearInterval(t) }, [])
  return <div className="now"><b>{at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone })}</b><span>{at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', timeZone: zone })}</span></div>
}

/** The page around every sign-in and set-up form. The coloured side says where you are: the till and its store, or the office. */
export function Door({ title, name, place, label, zone, wide, children }: { title: string; name?: string; place?: string; label?: string; zone?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="door"><div className={'sheet' + (wide ? ' wide' : '')}>
      <div className="show">
        <div className="brand"><img src="/icon.svg" alt="" /><span>SMA Retail V2</span></div>
        <Shopfront />
        <div className="where"><div>{label && <small>{label}</small>}<strong>{name ?? 'Welcome'}</strong>{place && <span>{place}</span>}</div><Now zone={zone} /></div>
      </div>
      <div className="form"><h1>{title}</h1><div className="stack">{children}</div></div>
    </div></div>
  )
}
