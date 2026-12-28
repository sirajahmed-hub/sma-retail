import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { cleanEpc } from '../lib/epc'
import type { PieceRow } from '../lib/pieces'

type Looked = { epc: string; known: boolean; free: boolean; variantId: string | null; sku: string | null; name: string | null; label: string }

/** Which of these EPCs cannot go on a new piece, and what has them. A tag that carries the barcode of another item counts too. */
export async function whoHas(epcs: string[], variantId?: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (let i = 0; i < epcs.length; i += 1000)
    for (const t of await api<Looked[]>('/rfid/look', { body: { epcs: epcs.slice(i, i + 1000) } })) {
      const name = t.name ? `${t.name}${t.label ? `, ${t.label}` : ''} (${t.sku})` : 'another item'
      if (!t.free) found.set(t.epc, t.variantId === variantId ? 'a piece of this item' : name)
      else if (!t.known && t.variantId && t.variantId !== variantId) found.set(t.epc, name)
    }
  return found
}

/** Looks at the EPCs in a list of pieces as they are typed, each once. */
export function useTaken(rows: PieceRow[], variantId?: string): Map<string, string> {
  const [taken, setTaken] = useState(new Map<string, string>())
  const asked = useRef(new Set<string>())
  useEffect(() => {
    const fresh = [...new Set(rows.map((r) => cleanEpc(r.epc)).filter((e): e is string => !!e && !asked.current.has(e)))]
    if (!fresh.length) return
    const timer = setTimeout(() => {
      fresh.forEach((e) => asked.current.add(e))
      // Without an answer the server still refuses a duplicate when it is saved.
      whoHas(fresh, variantId).then((m) => { if (m.size) setTaken((t) => new Map([...t, ...m])) }).catch(() => fresh.forEach((e) => asked.current.delete(e)))
    }, 300)
    return () => clearTimeout(timer)
  }, [rows, variantId])
  return taken
}
