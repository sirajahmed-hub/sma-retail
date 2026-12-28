import { useRef, useState, type ReactNode } from 'react'
import { api, query } from '../lib/api'
import { dateTime, day, plural } from '../lib/format'
import { useLiveApi } from '../lib/live'
import { toName } from '../lib/pieces'
import { Check, Notice, PAGE, Pager, Seg, Table, useTry } from '../lib/ui'
import { useSession } from './session'
import { TagReader } from './Stock'

type Tagged = { epc: string; serial: string; expires: string | null; lastSeenAt: string | null }
type Look = { epc: string; variantId: string | null; storeId: string | null; status: string | null }

/**
 * Pieces that leave the stock without a sale take their tags off with them. When all of them leave, that is every tag.
 * When some stay, it has to be known which ones leave: they are read, or picked from the list.
 * `out` is how many leave, in thousandths. `epcs` goes with the change, and `ready` says whether it can be saved.
 */
export function useLeaving(storeId: string, variantId: string, out: number, onHand: number): { box: ReactNode; epcs: string[]; ready: boolean } {
  const { zone } = useSession()
  const [page, setPage] = useState(0)
  const [how, setHow] = useState<'read' | 'list'>('read')
  const [picked, setPicked] = useState<string[]>([])
  const [others, setOthers] = useState(0)
  const [unknown, setUnknown] = useState(false)
  const round = useRef(0), run = useTry()
  // In the order of the EPCs, so the rows stay where they are while a reader reads.
  const { data, error } = useLiveApi<{ total: number; rows: Tagged[] }>(storeId && variantId ? '/rfid/tags' + query({ variantId, storeId, status: 'in-stock', made: 'false', by: 'epc', page, size: PAGE }) : null)
  // Another store has other pieces.
  const [at, setAt] = useState(storeId)
  if (at !== storeId) { setAt(storeId); setPicked([]); setOthers(0); setPage(0) }
  const left = onHand - out, need = data && out > 0 ? toName(data.total, out, left) : 0
  const again = () => { round.current++; setPicked([]); setOthers(0) }
  const read = (epcs: string[]) => {
    const now = round.current
    void run(async () => {
      const seen = await api<Look[]>('/rfid/look', { body: { epcs } })
      if (now !== round.current) return
      const mine = seen.filter((t) => t.variantId === variantId && t.storeId === storeId && t.status === 'in-stock').map((t) => t.epc)
      setPicked((p) => [...new Set([...p, ...mine])]); setOthers((n) => n + seen.length - mine.length)
    })
  }
  const turn = (epc: string) => setPicked((p) => (p.includes(epc) ? p.filter((e) => e !== epc) : [...p, epc]))
  const over = picked.length - need, named = need > 0 && !unknown
  const box = !data || out <= 0 ? null : left === 0 ? (data.total > 0 && <Notice>{data.total === 1 ? 'Its tag becomes' : `All ${data.total} tags become`} free. {data.total === 1 ? 'It' : 'They'} can go on any other item.</Notice>) : need > 0 && (
    <div className="stack tight">
      <div className="strong">Which {need === 1 ? 'piece leaves' : `${need} pieces leave`}?</div>
      {!unknown && <>
        <Seg label="How to choose" value={how} onChange={setHow} options={[['read', 'Read their tags'], ['list', 'Choose from the list']]} />
        {how === 'read' ? <><span className="muted small">Put only {need === 1 ? 'this piece' : `these ${need} pieces`} near the reader.</span><TagReader storeId={storeId} onStart={again} onTags={read} /></>
          : <div className="card"><Table rows={data.rows} rowKey={(t) => t.epc} onRow={(t) => turn(t.epc)} empty="" cols={[{ head: '', width: 40, cell: (t) => <input type="checkbox" aria-label={t.epc} checked={picked.includes(t.epc)} onChange={() => turn(t.epc)} /> }, { head: 'EPC', cell: (t) => <span className="mono">{t.epc}</span> }, ...(data.rows.some((t) => t.serial) ? [{ head: 'Serial number', cell: (t: Tagged) => t.serial }] : []), ...(data.rows.some((t) => t.expires) ? [{ head: 'Expires', cell: (t: Tagged) => t.expires && day(t.expires) }] : []), { head: 'Last read', cell: (t) => t.lastSeenAt && dateTime(t.lastSeenAt, zone) }]} />
            <Pager page={page} total={data.total} what={['EPC', 'EPCs']} onPage={setPage} /></div>}
        <div role="status"><b className="num">{picked.length} of {need}</b> chosen. Their tags become free for other items.</div>
        {over > 0 && <Notice kind="warn">{over === 1 ? '1 is' : `${over} are`} too many. {how === 'read' ? 'Take the others away and press Start again, or raise the quantity above.' : 'Untick some, or raise the quantity above.'}</Notice>}
        {others > 0 && how === 'read' && <Notice>{plural(others, 'tag is', 'tags are')} not of this item, so {others === 1 ? 'it is' : 'they are'} left out.</Notice>}
      </>}
      <Check checked={unknown} onChange={setUnknown}>I do not know which ones</Check>
      {unknown && <span className="muted small">The tags stay on this item. Count it in Stock, Counts to find out which are gone.</span>}
    </div>)
  return { box, epcs: named ? picked : [], ready: !!error || (!!data && (!named || over === 0)) }
}

/** What is said after stock went down. */
export const leftText = (free: number) => (free ? ` ${plural(free, 'tag is', 'tags are')} free.` : '')
