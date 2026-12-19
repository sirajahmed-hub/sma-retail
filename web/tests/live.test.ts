import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Watch } from '../src/lib/live'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setUp() {
  const page = { hidden: false, show: undefined as undefined | (() => void), addEventListener(_: string, f: () => void) { page.show = f }, removeEventListener() { page.show = undefined } }
  const server = { version: '1', asked: 0, down: false }
  const watch = new Watch(async () => { server.asked++; if (server.down) throw new Error('down'); return server.version }, () => page)
  return { page, server, watch }
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

test('it asks every three seconds, and tells each listener', async () => {
  const { server, watch } = setUp(), heard: string[] = [], other: string[] = []
  const stop = watch.listen((v) => heard.push(v)), stopOther = watch.listen((v) => other.push(v))
  await pass(0)
  server.version = '2'
  await pass(3000)
  expect([heard, other, server.asked]).toEqual([['1', '2'], ['1', '2'], 2])
  stop(); await pass(3000)
  expect([heard.length, other.length]).toEqual([2, 3])
  stopOther(); await pass(60_000)
  expect(server.asked).toBe(3)
})
test('a page nobody sees asks nothing, and catches up as soon as it is looked at', async () => {
  const { page, server, watch } = setUp(), heard: string[] = []
  watch.listen((v) => heard.push(v))
  await pass(0)
  page.hidden = true; server.version = '2'
  await pass(60_000)
  expect(server.asked).toBe(1)
  page.hidden = false; page.show!()
  await pass(0)
  expect(heard).toEqual(['1', '2'])
  await pass(3000)
  expect(server.asked).toBe(3)
})
test('it goes on after the connection was lost, and asks less often meanwhile', async () => {
  const { server, watch } = setUp(), heard: string[] = []
  watch.listen((v) => heard.push(v))
  await pass(0)
  server.down = true
  await pass(3000 + 20_000)
  expect(server.asked).toBe(4)
  server.down = false; server.version = '2'
  await pass(10_000)
  expect(heard.at(-1)).toBe('2')
})
