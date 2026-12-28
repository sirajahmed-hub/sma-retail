import { useRef, useState, type KeyboardEvent } from 'react'
import { Download, ListOrdered } from 'lucide-react'
import { query, useApi } from '../lib/api'
import { cleanEpc } from '../lib/epc'
import { count, plural } from '../lib/format'
import { Btn, Modal, Notice, Seg, Tag } from '../lib/ui'
import { blank, dupeLines, MOST, nextNumber, tagsMissing, takeTags, typedTwice, type Dupe, type PieceRow, type Source } from '../lib/pieces'
import { TagReader } from './Stock'
import { useTaken, whoHas } from './taken'

const FIRST = 100

/** Entering many pieces at once: fifty pieces, fifty EPCs. Each is read from the piece's own tag, or given by the system. With "must" there is no way without. */
export function PieceRows({ variantId, storeId, n, from, onFrom, serialized, must, rows, onRows }: { variantId: string; storeId: string; n: number; from: Source; onFrom: (from: Source) => void; serialized?: boolean; must?: boolean; rows: PieceRow[]; onRows: (rows: PieceRow[]) => void }) {
  const on = (from !== 'none' || !!serialized) && n <= MOST, company = from === 'read'
  const { data: next } = useApi<{ epcs: string[] }>(on && !company && n > 0 && variantId ? '/rfid/next' + query({ variantId, count: n }) : null)
  const [all, setAll] = useState(false)
  const [extra, setExtra] = useState(0)
  const [dupes, setDupes] = useState<Dupe[]>([])
  const box = useRef<HTMLDivElement>(null)
  const full = Array.from({ length: on ? n : 0 }, (_, i) => rows[i] ?? blank)
  const set = (i: number, p: Partial<PieceRow>) => onRows(full.map((r, x) => (x === i ? { ...r, ...p } : r)))
  // Tags go into the next empty places, in the order they are read. A tag read twice is taken once.
  const now = useRef(full)
  now.current = full
  const read = async (epcs: string[]) => {
    // A tag that something else has already is not taken for this piece. If nobody answers, the server says so when it is saved.
    const taken = await whoHas(epcs, variantId || undefined).catch(() => new Map<string, string>())
    setDupes((d) => takeTags([], d, epcs, taken).dupes)
    const list = [...now.current], have = new Set(list.map((r) => r.epc))
    let over = 0
    for (const epc of epcs) {
      if (have.has(epc) || taken.has(epc)) continue
      const at = list.findIndex((r) => !r.epc)
      if (at < 0) { over++; continue }
      list[at] = { ...list[at], epc }; have.add(epc)
    }
    now.current = list
    setExtra(over); onRows(list)
  }
  const typed = useTaken(on ? rows : [], variantId || undefined), twice = typedTwice(full)
  const wrong = (r: PieceRow) => { const e = cleanEpc(r.epc); return !!r.epc && (!e || typed.has(e) || twice.has(e)) }
  const said = [...dupeLines(takeTags([], dupes, full.map((r) => cleanEpc(r.epc) ?? ''), typed).dupes), ...[...twice].map((e) => `Duplicate EPC: ${e} is in this list twice. Each piece needs its own.`)]
  // A scanner ends each code with Enter: go on to the same box of the next piece instead of saving the form.
  const enter = (e: KeyboardEvent<HTMLInputElement>, i: number, kind: string) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (i + 1 >= FIRST) setAll(true)
    setTimeout(() => box.current?.querySelector<HTMLInputElement>(`[data-piece="${kind}${i + 1}"]`)?.focus())
  }
  const fill = () => {
    let last = ''
    onRows(full.map((r) => { const serial = r.serial.trim() || nextNumber(last) || ''; last = serial; return { ...r, serial } }))
  }
  const tags = full.filter((r) => r.epc).length, serials = full.filter((r) => r.serial.trim()).length
  let given = 0
  const shown = full.slice(0, all ? n : FIRST).map((r, i) => ({ r, i, auto: r.epc ? '' : company ? 'Read the tag of this piece' : next?.epcs[given++] ?? 'Given when you save' }))
  return (
    <div className="stack tight">
      <div className="field"><span>EPC of each piece</span><Seg label="EPC of each piece" value={serialized && from === 'none' ? 'give' : from} onChange={onFrom} options={[['read', 'Read its tag'], ['give', 'New, from the system'], ...(serialized || must ? [] : [['none', 'No EPC'] as [Source, string]])]} /></div>
      {n > MOST && <Notice>{`EPCs can be given to ${count(MOST)} pieces at a time. ${serialized ? 'Add them in smaller lots.' : 'These will have none. To give them EPCs, add them in smaller lots.'}`}</Notice>}
      {on && n > 0 && <>
        <div className="row wrap between"><span><b className="num">{plural(n, 'piece')}</b>: {plural(tags, 'EPC')} read from tags, <b className="num">{count(n - tags)}</b> {company ? 'not read yet' : 'given by the system'}{serialized && `, ${serials} of ${n} serial numbers`}</span>
          {serialized && serials > 0 && serials < n && nextNumber(full[0].serial) && <Btn size="small" icon={<ListOrdered size={16} />} onClick={fill}>Number the rest in order</Btn>}</div>
        <TagReader storeId={storeId} onTags={(e) => void read(e)} />
        {said.length > 0 && <Notice kind="bad"><div className="stack tight">{said.slice(0, 6).map((s) => <div key={s}>{s}</div>)}</div></Notice>}
        {extra > 0 && <Notice kind="warn">{plural(extra, 'more tag was', 'more tags were')} read than there are pieces. Check the quantity.</Notice>}
        <div className={'piece-rows' + (serialized ? ' two' : '')} ref={box}>
          <div className="head"><span>No.</span><span>EPC</span>{serialized && <span>Serial number</span>}</div>
          {shown.map(({ r, i, auto }) => <div key={i}><span className="num muted">{i + 1}</span>
            <input className="input mono" data-piece={`e${i}`} aria-label={`EPC of piece ${i + 1}`} aria-invalid={wrong(r)} autoComplete="off" spellCheck={false} placeholder={auto} value={r.epc} onChange={(e) => set(i, { epc: e.target.value.toUpperCase() })} onKeyDown={(e) => enter(e, i, 'e')} />
            {serialized && <input className="input" data-piece={`s${i}`} aria-label={`Serial number of piece ${i + 1}`} autoComplete="off" spellCheck={false} maxLength={40} value={r.serial} onChange={(e) => set(i, { serial: e.target.value.toUpperCase() })} onKeyDown={(e) => enter(e, i, 's')} />}</div>)}
        </div>
        {!all && n > FIRST && <div><Btn size="small" onClick={() => setAll(true)}>Show all {count(n)}</Btn></div>}
        {!company ? <span className="small muted">The grey EPCs are given by the system. To use a tag that is already on a piece, read it or type its EPC in that line.</span> : tagsMissing(rows, n, from) === 0 && !full.some(wrong) && <Notice kind="good">Every piece has the EPC of its own tag.</Notice>}
      </>}
    </div>
  )
}

/** After saving: which EPCs were given, and how to get them onto tags. */
export function PiecesDone({ title, text, epcs, read, entryId, onClose }: { title: string; text: string; epcs: string[]; read?: boolean; entryId?: string; onClose: () => void }) {
  return (
    <Modal title={title} width={560} onClose={onClose} footer={<>{entryId && <a className="btn" href={'/api/rfid/tags.csv' + query({ entryId })} download><Download size={17} />Download the list</a>}<span className="grow" /><Btn look="primary" data-first onClick={onClose}>Done</Btn></>}>
      <div className="stack">
        <Notice kind="good">{text}</Notice>
        <div className="feed">{epcs.slice(0, 300).map((e, i) => <div key={e}><span className="num muted" style={{ minWidth: 34 }}>{i + 1}</span><span className="mono grow">{e}</span></div>)}</div>
        {epcs.length > 300 && <p className="small muted">The first 300 of {count(epcs.length)}. The file has all of them.</p>}
        {!read && <p className="small muted">A reader can only find a piece once its EPC is on a tag. Write these EPCs onto tags with a label printer. If a piece already has a tag, open its line in Stock, RFID, EPC list and read that tag.</p>}
      </div>
    </Modal>
  )
}

export const MadeTag = () => <Tag kind="warn">Not on a tag yet</Tag>
