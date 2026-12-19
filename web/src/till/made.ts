// EPCs made by the server: "SMA" in hex, the item's number (8 digits) and the piece's number (10 digits).
// A shop can have many thousands of pieces, so the server sends them as runs, [1, 250, 260, 300] for
// pieces 1 to 250 and 260 to 300, and this writes a single EPC out only when somebody needs it.

export type Made = { v: string; no: number; r: number[] }
const START = '534D41'

export const madeEpc = (item: number, piece: number) => START + String(item).padStart(8, '0') + String(piece).padStart(10, '0')

export function* pieceNos(m: Made) { for (let i = 0; i < m.r.length; i += 2) for (let n = m.r[i]; n <= m.r[i + 1]; n++) yield n }

/** Whether this text could stand anywhere inside such an EPC. Saves looking through all of them for a name. */
export const madePart = (part: string) => part.length >= 3 && (/^\d+$/.test(part) || START.includes(part) || [1, 2, 3, 4, 5, 6].some((n) => part.startsWith(START.slice(-n)) && /^\d*$/.test(part.slice(n))))

/** The item a whole EPC belongs to, when the piece is in stock. */
export function sameMade(epc: string, items: Map<number, Made>): Made | undefined {
  const hit = /^534D41(\d{8})(\d{10})$/.exec(epc)
  const m = hit ? items.get(Number(hit[1])) : undefined
  if (!m) return undefined
  const n = Number(hit![2])
  for (let i = 0; i < m.r.length; i += 2) if (n >= m.r[i] && n <= m.r[i + 1]) return m
  return undefined
}
