import { useEffect, useRef, useState } from 'react'
import { Bell, CircleCheck } from 'lucide-react'
import { AlarmBar, FRESH, type Alarm } from '../lib/alarm'
import { api, query } from '../lib/api'
import { ago } from '../lib/format'
import { kinds, stillSeen, type NoticeRow } from '../lib/levels'
import { useLiveApi } from '../lib/live'
import { Link, useNavigate } from '../lib/nav'
import { Btn, Empty, Modal, Seg, Table, Tag, useToast } from '../lib/ui'
import { useSession } from './session'

/** The bell: low, critical and high stock, dates, older stock left behind, and unpaid goods at the door, which also sound the alarm. */
export function Notices() {
  const { me, store, can } = useSession()
  const place = 'sma-seen-' + me.id
  const { data } = useLiveApi<{ total: number; kinds: Record<string, number>; rows: NoticeRow[] }>(can('stock', 'rfid', 'purchasing', 'reports') ? '/notices' + query({ storeId: store }) : null)
  const [seen, setSeen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(place) ?? '[]') } catch { return [] } })
  const [open, setOpen] = useState(false)
  const told = useRef<Set<string> | null>(null)
  const say = useToast()
  const rows = data?.rows ?? []
  const fresh = rows.filter((r) => !seen.includes(r.key))
  const see = (keys: string[]) => { const next = [...new Set([...stillSeen(seen, store ? [...rows, ...seen.map((key) => ({ key }))] : rows), ...keys])]; setSeen(next); localStorage.setItem(place, JSON.stringify(next)) }

  // Something new is also said in a message, once. What was there when the page was opened only shows on the bell.
  useEffect(() => {
    if (!data) return
    const before = told.current
    told.current = new Set([...(before ?? []), ...data.rows.map((r) => r.key)])
    if (!before) return
    const now = data.rows.filter((r) => !before.has(r.key) && r.kind !== 'door')
    if (now.length === 1) say(`${kinds[now[0].kind][0]}: ${now[0].name}. ${now[0].text}`, kinds[now[0].kind][1] === 'bad')
    else if (now.length) say(`${now.length} new notices. Press the bell to see them.`)
  }, [data, say])
  // Another store chosen: what is in its list is not new.
  useEffect(() => { told.current = null }, [store])

  // What was unpaid at the door is on the bell until someone has checked it. Only a fresh one makes a noise.
  const [ended, setEnded] = useState<string[]>([])
  const alarms: Alarm[] = rows.filter((r) => r.kind === 'door' && r.at && !ended.includes(r.key) && Date.now() - Date.parse(r.at) < FRESH).map((r) => ({ key: r.key, item: r.name, where: r.text.replace(/^Not paid, seen at /, ''), at: Date.parse(r.at!) }))
  const checked = async () => {
    setEnded((e) => [...e, ...alarms.map((a) => a.key)])
    for (const a of alarms) await api(`/rfid/alerts/${a.key.slice(5)}/clear`, { method: 'POST' }).catch(() => say('It could not be marked. It stays in Stock, RFID, Door alarms.', true))
  }
  if (!can('stock', 'rfid', 'purchasing', 'reports')) return null
  return (
    <>
      <button type="button" className={'btn small bell' + (fresh.length ? ' new' : '')} aria-label={fresh.length ? `Notices, ${fresh.length} new` : 'Notices'} title="Low stock, expiry dates and door alarms" onClick={() => setOpen(true)}><Bell size={16} />Notices{fresh.length > 0 && <b>{fresh.length > 99 ? '99+' : fresh.length}</b>}</button>
      {open && <NoticeList rows={rows} kindsNow={data?.kinds ?? {}} isNew={(r) => !seen.includes(r.key)} onClose={() => { see(rows.map((r) => r.key)); setOpen(false) }} />}
      <AlarmBar alarms={alarms} action="Mark as checked" onClose={() => void checked()} />
    </>
  )
}

function NoticeList({ rows, kindsNow, isNew, onClose }: { rows: NoticeRow[]; kindsNow: Record<string, number>; isNew: (r: NoticeRow) => boolean; onClose: () => void }) {
  const { stores, store, can } = useSession()
  const [kind, setKind] = useState('')
  const go = useNavigate()
  const here = Object.keys(kinds).filter((k) => kindsNow[k])
  return (
    <Modal title="Notices" width={820} onClose={onClose} footer={<>{can('settings') && <Link to="/admin/settings" className="btn" onClick={onClose}>Change when stock is low</Link>}<span className="grow" /><Btn look="primary" onClick={onClose}>Close</Btn></>}>
      <div className="stack">
        {here.length > 1 && <Seg label="Kind" value={kind} onChange={setKind} options={[['', 'All'], ...here.map((k): [string, string] => [k, `${kinds[k][0]} (${kindsNow[k]})`])]} />}
        <section className="card"><Table what={['notice', 'notices']} about={kind} rows={rows.filter((r) => !kind || r.kind === kind)} rowKey={(r) => r.key} onRow={(r) => { onClose(); go(kinds[r.kind][2]) }} empty={<Empty icon={<CircleCheck size={34} strokeWidth={1.5} />}>All is well. Nothing needs you now.</Empty>} cols={[
          { head: '', cell: (r) => <Tag kind={kinds[r.kind][1]}>{kinds[r.kind][0]}</Tag> }, { head: 'Item', cell: (r) => <>{isNew(r) && <i className="dot" title="New" />}<span className="strong">{r.name}</span><div className="sub">{r.sku}{stores.length > 1 && !store && `, ${r.store}`}</div></> },
          { head: 'What', cell: (r) => <span className="wrap-text">{r.text}{r.at && <span className="muted">, {ago(r.at)}</span>}</span> }]} /></section>
      </div>
    </Modal>
  )
}
