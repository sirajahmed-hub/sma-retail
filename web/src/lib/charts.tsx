import { useEffect, useRef, useState, type ReactNode } from 'react'
import { count, day, rs } from './format'

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(640)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const o = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width)))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  return [ref, w] as const
}

/** Clean round steps for an axis that starts at zero. */
function ticks(max: number) {
  const raw = Math.max(max, 1) / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step)
}
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

export type Day = { date: string; total: number; count: number; profit: number | null }

/** Sales for each day as columns, with the average as a reference line. */
export function DailySales({ days }: { days: Day[] }) {
  const [ref, w] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const h = 236, left = 46, right = 4, top = 22, bottom = 26
  const t = ticks(Math.max(...days.map((d) => d.total)) / 100)
  const max = t[t.length - 1] * 100
  const band = (w - left - right) / days.length
  const bar = Math.min(24, band - 2)
  const y = (v: number) => top + (h - top - bottom) * (1 - Math.max(0, v) / max)
  const x = (i: number) => left + band * i + (band - bar) / 2
  const done = days.slice(0, -1).filter((d) => d.count > 0)
  const average = done.length ? done.reduce((s, d) => s + d.total, 0) / done.length : 0
  const every = Math.ceil(days.length / (w / 78))
  const d = at === null ? null : days[at]
  return (
    <div className="chart" ref={ref}>
      <svg height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Sales for each of the last ${days.length} days. Average ${rs(Math.round(average / 100) * 100)} a day.`} onMouseLeave={() => setAt(null)}>
        {t.map((v) => <g key={v}><line x1={left} x2={w - right} y1={y(v * 100)} y2={y(v * 100)} stroke={v === 0 ? 'var(--axis)' : 'var(--grid)'} /><text x={left - 8} y={y(v * 100) + 4} textAnchor="end">{v >= 1000 || max >= 1e6 ? compact.format(v) : v}</text></g>)}
        {days.map((d, i) => {
          const top0 = y(d.total), r = Math.min(4, bar / 2, y(0) - top0)
          return (
            <g key={d.date}>
              {d.total > 0 && <path d={`M${x(i)},${y(0)}V${top0 + r}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}V${y(0)}z`} fill="var(--series-1)" opacity={at === null || at === i ? 1 : 0.45} />}
              {(days.length - 1 - i) % every === 0 && <text x={x(i) + bar / 2} y={h - 7} textAnchor="middle">{i === days.length - 1 ? 'Today' : day(d.date).replace(/ \d{4}$/, '')}</text>}
              <rect x={left + band * i} y={top} width={band} height={h - top - bottom} fill="transparent" tabIndex={0} role="listitem" aria-label={`${day(d.date, true)}: ${rs(d.total)}, ${count(d.count)} sales`}
                onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} style={{ outline: 'none' }} />
            </g>
          )
        })}
        {average > 0 && <g><line x1={left} x2={w - right} y1={y(average)} y2={y(average)} stroke="var(--ink-2)" strokeWidth="1.5" strokeDasharray="6 4" pointerEvents="none" /><text x={w - right} y={14} textAnchor="end">Dashed line: average {rs(Math.round(average / 100) * 100)} a day</text></g>}
      </svg>
      {d && at !== null && <div className="tip" style={{ left: Math.min(Math.max(x(at) + bar / 2, 90), w - 90), top: Math.max(y(d.total) - 8, 62) }}><b>{rs(d.total)}</b><div className="muted">{day(d.date, true).replace(/ \d{4}$/, '')} · {count(d.count)} sales</div>{d.profit !== null && <div className="muted">Gross profit {rs(d.profit)}</div>}</div>}
    </div>
  )
}

/** A ranked list where each bar shows its size and each value is written out. */
export function Bars({ rows, value }: { rows: { name: string; amount: number; note?: ReactNode }[]; value: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.amount), 1)
  return (
    <div className="bars">
      {rows.map((r) => (
        <div key={r.name}>
          <div className="row between small" style={{ marginBottom: 4 }}><span className="clip">{r.name}{r.note && <span className="muted"> {r.note}</span>}</span><span className="strong num">{value(r.amount)}</span></div>
          <div className="bar" style={{ width: `${Math.max(0, r.amount / max) * 100}%` }} />
        </div>
      ))}
    </div>
  )
}
