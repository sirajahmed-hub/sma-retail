// Selecting rows in a list, the way Excel does it. What is selected is kept on the server as ticks, so it lasts from page to page.

/** How a row was reached: a plain click or key, its tick box, Ctrl and click, Shift and click, Shift and an arrow key, or only looked at. */
export type How = 'one' | 'box' | 'add' | 'to' | 'grow' | 'look'

/** What was selected just now, shown before the server has answered. `clear`: the ticks the server told of before are gone. `n`: how many are selected, once that changed. */
export type Sel = { over: Record<string, boolean>; clear: boolean; n: number | null }
export const AS_TOLD: Sel = { over: {}, clear: false, n: null }
export const NOTHING: Sel = { over: {}, clear: true, n: 0 }
export const isPicked = (s: Sel, r: { id: string; flagged: boolean }) => s.over[r.id] ?? (s.clear ? false : r.flagged)
export const onlyThese = (ids: string[]): Sel => ({ over: Object.fromEntries(ids.map((id) => [id, true])), clear: true, n: ids.length })
/** The box above the ticks. With several pages, how many are selected tells of the rows that are not here yet. */
export const allBox = (total: number, picked: number, here: { flagged: boolean }[]): 'all' | 'some' | 'none' => (total > 0 && picked >= total && here.length > 0 && here.every((r) => r.flagged) ? 'all' : picked > 0 ? 'some' : 'none')
export const turned = (s: Sel, id: string, on: boolean, told: number): Sel => ({ ...s, over: { ...s.over, [id]: on }, n: Math.max(0, (s.n ?? told) + (on ? 1 : -1)) })

type Job = { kind: string; dropped: boolean }
let last: Promise<unknown> = Promise.resolve()
let waiting: Job[] = []
/**
 * Ticks go to the server one after the other. A whole new selection makes the ones still waiting needless,
 * so holding Shift and an arrow key does not send a hundred of them.
 */
export function sendTicks(kind: string, send: () => Promise<unknown>, whole = false): Promise<void> {
  if (whole) for (const w of waiting) if (w.kind === kind) w.dropped = true
  const job = { kind, dropped: false }
  waiting.push(job)
  const done = last.then(async () => { waiting = waiting.filter((w) => w !== job); if (!job.dropped) await send() })
  last = done.catch(() => {})
  return done
}
/** Waits until the server knows what is selected. Ask this before anything is done with the selected rows. */
export const ticksSaved = () => last
