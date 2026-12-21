'use client'
import { useEffect, useState, type ReactNode } from 'react'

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
        <Now zone={zone} />
        <div className="where"><div>{label && <small>{label}</small>}<strong>{name ?? 'Welcome'}</strong>{place && <span>{place}</span>}</div></div>
      </div>
      <div className="form"><h1>{title}</h1><div className="stack">{children}</div></div>
    </div></div>
  )
}
