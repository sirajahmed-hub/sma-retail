// When stock is low, critical or too high. The server decides by the same rule (Limits.Mark in Fifo.cs). Quantities are in thousandths.

import { day, qty } from './format'

export type Limits = { critical: number; low: number; high: number }
export type Mark = 'out' | 'critical' | 'low' | 'high' | ''

/** `known` is false for an item this store never had: then only its own reorder level counts. */
export const levelMark = (onHand: number, reorderPoint: number, l: Limits, known = true): Mark =>
  onHand <= 0 ? 'out' : onHand < l.critical ? 'critical' : (known && onHand < l.low) || (reorderPoint > 0 && onHand <= reorderPoint) ? 'low' : l.high > 0 && onHand > l.high ? 'high' : ''

// ---------- old stock in front, new stock behind ----------

/** What to do with what is on the shelf already, before new stock is put there. `later` are pieces that expire after the new ones. */
export function olderText({ older, later, since }: { older: number; later: number; since: string | null }) {
  if (older <= 0 && later <= 0) return ''
  if (later <= 0) return `Already there: ${qty(older)}${since ? `, the oldest from ${day(since)}` : ''}. Put those in front, and the new ones behind.`
  if (older <= 0) return `The new ones expire before the ${qty(later)} already there. Put the new ones in front.`
  return `Put the ${qty(older)} that expire first in front, then the new ones, then the other ${qty(later)}.`
}

// ---------- the list in the bell ----------

export type NoticeRow = { key: string; kind: string; storeId: string; store: string; name: string; sku: string; text: string; at: string | null }
/** What each kind is called, and the page where something can be done about it. */
export const kinds: Record<string, [title: string, tone: 'bad' | 'warn' | 'info', to: string]> = {
  door: ['Not paid', 'bad', '/stock/rfid?view=alerts'], out: ['None left', 'bad', '/stock?show=out'], critical: ['Critical', 'bad', '/stock?show=low'], low: ['Low', 'warn', '/stock?show=low'],
  expired: ['Expired', 'bad', '/stock/fifo?show=expired'], front: ['Older left behind', 'warn', '/stock/fifo?show=front'], soon: ['Expires soon', 'warn', '/stock/fifo?show=soon'], high: ['High', 'info', '/stock?show=high'],
}

/** The keys a person has seen. What is over is forgotten, so it is told again when it comes back. */
export const stillSeen = (seen: string[], rows: { key: string }[]) => { const now = new Set(rows.map((r) => r.key)); return seen.filter((k) => now.has(k)) }
