import { Link, useNavigate, useSearchParams } from '../lib/nav'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { query, useApi } from '../lib/api'
import { count, day, money, percent, qty } from '../lib/format'
import { Btn, Notice, printPage, Table } from '../lib/ui'
import { useRange, useSession } from './session'

type Known = { key: string; title: string; help: string }
type Column = { name: string; type: string; sum: boolean }
type Report = { title: string; note: string; columns: Column[]; rows: (string | number | null)[][] }

export default function Reports() {
  const [params] = useSearchParams()
  const key = params.get('show')
  return key ? <View key={key} name={key} /> : <Index />
}

function Index() {
  const { data, error } = useApi<Known[]>('/reports')
  return (
    <div className="page">
      <div className="page-head"><div><h1>Reports</h1><p>Each one can be printed, or saved as a CSV file for Excel.</p></div></div>
      {error && <Notice kind="bad">{error}</Notice>}
      <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>{data?.map((r) => <Link key={r.key} to={'/reports?show=' + r.key} className="card tile"><h2>{r.title}</h2><p className="muted small" style={{ marginTop: 3 }}>{r.help}</p></Link>)}</div>
    </div>
  )
}

const right = (t: string) => ['money', 'qty', 'count', 'percent'].includes(t)
function show(v: string | number | null, type: string) {
  if (v === null || v === undefined) return ''
  if (type === 'money') return money(v as number)
  if (type === 'qty') return qty(v as number)
  if (type === 'count') return count(v as number)
  if (type === 'percent') return percent(v as number)
  return type === 'date' ? day(String(v)) : String(v)
}

function View({ name: key }: { name: string }) {
  const go = useNavigate()
  const { store, stores, today } = useSession()
  const [range, picker] = useRange('month')
  const q = query({ ...range, storeId: store })
  const { data: r, loading, error } = useApi<Report>(`/reports/${key}${q}`)
  const sums = r?.columns.map((c, i) => (c.sum ? r.rows.reduce((s, x) => s + (Number(x[i]) || 0), 0) : null))
  const strong = key === 'profit' ? ['Gross profit', 'Profit'] : []
  return (
    <div className="page">
      <div className="page-head"><div><Btn className="no-print" look="quiet" size="small" icon={<ArrowLeft size={16} />} onClick={() => go('/reports')} style={{ marginLeft: -10 }}>All reports</Btn><h1>{r?.title ?? 'Report'}</h1><p>{key === 'stock' ? 'Today' : `${day(range.from)} to ${day(range.to)}`}, {stores.find((s) => s.id === store)?.name ?? 'all stores'}. {r?.note}</p></div>
        <div className="row no-print"><Btn icon={<Printer size={17} />} disabled={!r} onClick={() => printPage(`${r!.title} ${key === 'stock' ? today : range.from === range.to ? range.to : `${range.from} to ${range.to}`}`)}>Print</Btn><a className="btn" href={`/api/reports/${key}${q}&format=csv`} download><Download size={17} />CSV for Excel</a></div></div>
      {key !== 'stock' && <div className="filters no-print">{picker}</div>}
      <section className="card"><Table about={q} rows={r?.rows} loading={loading} error={error} rowKey={(x) => String(r!.rows.indexOf(x))} empty="Nothing to show for these dates."
        cols={(r?.columns ?? []).map((c, i) => ({ head: c.name, n: right(c.type), cell: (x: Report['rows'][number]) => (strong.includes(String(x[0])) ? <b>{show(x[i], c.type)}</b> : show(x[i], c.type)) }))}
        foot={sums?.some((s) => s !== null) ? <tr>{sums.map((s, i) => <td key={i} className={right(r!.columns[i].type) ? 'n' : ''}>{i === 0 ? 'Total' : s === null ? '' : show(s, r!.columns[i].type)}</td>)}</tr> : undefined} /></section>
    </div>
  )
}
