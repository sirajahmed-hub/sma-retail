// Entering many pieces of one item at once, each with its own EPC and, for some items, its own serial number.
import { cleanEpc } from './epc'

/** One piece being entered. An empty EPC means the system gives it one. */
export type PieceRow = { epc: string; serial: string }

type Near = { epc: string; variantId: string | null; sku: string | null; name: string | null; label: string }
/** The items whose tags were read, the one with the most tags first. A tag that belongs to nothing here is left out. */
export function itemsNear(tags: Near[]) {
  const items = new Map<string, { id: string; name: string; label: string; sku: string; epcs: string[] }>()
  for (const t of tags) {
    if (!t.variantId) continue
    const have = items.get(t.variantId)
    if (have) have.epcs.push(t.epc)
    else items.set(t.variantId, { id: t.variantId, name: t.name ?? '', label: t.label, sku: t.sku ?? '', epcs: [t.epc] })
  }
  return [...items.values()].sort((a, b) => b.epcs.length - a.epcs.length || a.name.localeCompare(b.name))
}
export const blank: PieceRow = { epc: '', serial: '' }
/** The server gives EPCs to this many pieces at a time. */
export const MOST = 2000

/** How many single pieces a quantity is, or 0 when it is not counted in pieces. Quantities are in thousandths. */
export const piecesIn = (qty: number | null, weighed?: boolean) => (!weighed && qty && qty > 0 && qty % 1000 === 0 ? qty / 1000 : 0)

/** Where the EPCs come from: the system gives them, the company put tags on the pieces already, or there are none. */
export type Source = 'give' | 'read' | 'none'

/** What the server needs: the pieces something was entered for, and how many more to give an EPC. */
export function piecesBody(rows: PieceRow[], n: number, from: Source) {
  if (from === 'none' || n > MOST) return { pieces: [], make: 0 }
  const said = rows.slice(0, n).filter((r) => r.epc.trim() || r.serial.trim())
  return { pieces: said.map((r) => ({ epc: r.epc.trim() || null, serial: r.serial.trim() || null })), make: from === 'read' ? 0 : n - said.length }
}

/** With the company's own tags, how many pieces nobody has read yet. No EPC is made up for those. */
export const tagsMissing = (rows: PieceRow[], n: number, from: Source) => (from === 'read' ? n - rows.slice(0, n).filter((r) => cleanEpc(r.epc)).length : 0)

/** When stock goes down, how many of the pieces with a tag have to be named, so that the right tags come off. Quantities are in thousandths. */
export const toName = (tags: number, out: number, left: number) => (left <= 0 ? 0 : Math.max(0, Math.min(Math.floor(out / 1000), tags - Math.floor(left / 1000))))

/** An EPC that cannot be used because something has it already, and what that is. */
export type Dupe = { epc: string; of: string }

/** Tags that were read, put with those of one item. "taken" says what has an EPC already: another item, or another line. Each is reported once. */
export function takeTags(have: string[], dupes: Dupe[], fresh: string[], taken: Map<string, string>): { epcs: string[]; dupes: Dupe[] } {
  const epcs = [...have], all = [...dupes]
  for (const epc of fresh) {
    const of = taken.get(epc)
    if (of) { if (!all.some((d) => d.epc === epc)) all.push({ epc, of }) } else if (!epcs.includes(epc)) epcs.push(epc)
  }
  return { epcs, dupes: all }
}

/** What to say about duplicates: one line for each item that has them already. */
export function dupeLines(dupes: Dupe[]): string[] {
  const by = new Map<string, string[]>()
  for (const d of dupes) by.set(d.of, [...(by.get(d.of) ?? []), d.epc])
  return [...by].map(([of, epcs]) => (epcs.length === 1 ? `Duplicate EPC: ${epcs[0]} belongs to ${of} already.` : `${epcs.length} duplicate EPCs belong to ${of} already: ${epcs.slice(0, 2).join(', ')}${epcs.length > 2 ? ' and more' : ''}.`))
}

/** EPCs entered more than once in one list of pieces. */
export function typedTwice(rows: PieceRow[]): Set<string> {
  const seen = new Set<string>(), twice = new Set<string>()
  for (const r of rows) { const e = cleanEpc(r.epc); if (e) (seen.has(e) ? twice : seen).add(e) }
  return twice
}

/** The EPCs in a file from a handheld, whatever else is in it. One EPC may be written in groups of four, and one line may hold several. */
export function epcsIn(text: string): string[] {
  const found = text.split(/[\r\n\t,;"'|]+/).flatMap((cell) => { const parts = cell.trim().split(/\s+/).map(cleanEpc); return parts.some((p) => p) ? parts : [cleanEpc(cell)] })
  return [...new Set(found.filter((e): e is string => !!e))]
}

/** Whether some of the pieces still need their serial number. */
export const piecesMissing = (rows: PieceRow[], n: number) => rows.slice(0, n).filter((r) => r.serial.trim()).length < n

/** SN-0099 is followed by SN-0100. Null when the number does not end in digits. */
export const nextNumber = (s: string) => { const m = /^(.*?)(\d{1,15})$/.exec(s.trim()); return m ? m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0') : null }
