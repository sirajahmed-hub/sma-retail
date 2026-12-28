/** The typed words. A comma separates words too, because items are shown as "Bath soap, Rose". */
export const wordsOf = (text: string) => text.toLowerCase().split(/[\s,]+/).filter(Boolean)
/** Every typed word begins a word of its own in the text. */
export const begins = (typed: string[], text: string) => {
  const left = text.toLowerCase().split(/[\s,()/&-]+/)
  return [...typed].sort((a, b) => b.length - a.length).every((w) => { const at = left.findIndex((x) => x.startsWith(w)); if (at < 0) return false; left.splice(at, 1); return true })
}
type Text = string | null | undefined

/**
 * How every search answers, at the till and in the office: what begins with the typed letters comes alone. Only when nothing does, words that begin with them count, and at last a piece from the middle.
 * `starts` are the texts that can begin with it, `words` the ones whose words count, one group after the other, and `all` everything to look in.
 */
export function best<T>(rows: T[], text: string, starts: (r: T) => Text[], words: ((r: T) => Text[])[], all: (r: T) => Text[]): T[] {
  const t = text.trim().toLowerCase(), typed = wordsOf(t)
  if (!typed.length) return rows
  const ways: ((r: T) => boolean)[] = [(r) => starts(r).some((x) => x?.toLowerCase().startsWith(t)), ...words.map((of) => (r: T) => begins(typed, of(r).filter(Boolean).join(' '))),
    (r) => { const x = all(r).join(' ').toLowerCase(); return typed.every((w) => x.includes(w)) }]
  for (const way of ways) { const found = rows.filter(way); if (found.length) return found }
  return []
}
