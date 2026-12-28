import { expect, test } from 'vitest'
import { allBox, AS_TOLD, isPicked, NOTHING, onlyThese, sendTicks, ticksSaved, turned } from '../src/lib/pick'

const a = { id: 'a', flagged: true }, b = { id: 'b', flagged: false }

test('what was selected just now counts before what the server told', () => {
  expect([isPicked(AS_TOLD, a), isPicked(AS_TOLD, b)]).toEqual([true, false])
  expect([isPicked(NOTHING, a), isPicked(NOTHING, b)]).toEqual([false, false])
  const only = onlyThese(['b'])
  expect([isPicked(only, a), isPicked(only, b), only.n]).toEqual([false, true, 1])
})

test('the box above the ticks: all, some or none', () => {
  const on = { flagged: true }, off = { flagged: false }
  expect(allBox(0, 0, [])).toBe('none')
  expect(allBox(30, 0, [off, off])).toBe('none')
  expect(allBox(30, 4, [on, off])).toBe('some')
  expect(allBox(30, 10, [on, on])).toBe('some') // the first page only
  expect(allBox(30, 30, [on, on])).toBe('all')
  expect(allBox(2, 5, [on, off])).toBe('some') // five others were ticked before looking for these two
  expect(allBox(2, 5, [on, on])).toBe('all')
})

test('one more or one less keeps the count', () => {
  const more = turned(AS_TOLD, 'b', true, 1)
  expect([isPicked(more, a), isPicked(more, b), more.n]).toEqual([true, true, 2])
  expect(turned(more, 'a', false, 1).n).toBe(1)
  expect(turned(NOTHING, 'a', false, 0).n).toBe(0)
})

test('ticks are sent in order, and a new selection replaces those still waiting', async () => {
  const sent: string[] = []
  let open = () => {}
  const send = (name: string) => async () => { sent.push(name) }
  void sendTicks('items', () => new Promise<void>((r) => { sent.push('first'); open = r }))
  await Promise.resolve()
  void sendTicks('items', send('second')); void sendTicks('clients', send('client')); void sendTicks('items', send('third'), true); void sendTicks('items', send('fourth'), true)
  open()
  await ticksSaved()
  expect(sent).toEqual(['first', 'client', 'fourth'])
})

test('one that fails does not stop the next', async () => {
  const sent: string[] = []
  const bad = sendTicks('items', async () => { throw new Error('no') })
  void sendTicks('items', async () => { sent.push('next') })
  await expect(bad).rejects.toThrow('no')
  await ticksSaved()
  expect(sent).toEqual(['next'])
})
