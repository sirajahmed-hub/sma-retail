import { describe, expect, it } from 'vitest'
import { Typing } from '../src/lib/scanner'

/** Types the text with this many milliseconds between two characters, and says what it was taken for. */
const type = (text: string, ms: number | ((i: number) => number), t = new Typing(), from = 1000) => {
  let at = from
  for (const [i, c] of [...text].entries()) { at += i ? (typeof ms === 'number' ? ms : ms(i)) : 0; t.add(c, at) }
  return t.end(at + 10)
}

describe('telling a scanner from a person', () => {
  it('knows a scan by its speed', () => {
    expect(type('8964000056080', 2)).toBe('8964000056080')
    expect(type('8964000056080', 20)).toBe('8964000056080')
    expect(type('LHR-1-000312', (i) => (i % 4 ? 8 : 60))).toBe('LHR-1-000312') // a computer that is busy for a moment
  })
  it('leaves what a person types alone', () => {
    expect(type('8964000056080', 90)).toBeNull()
    expect(type('honey soap', 60)).toBeNull()
    expect(type('12345', 2)).toBeNull() // too short to be sure
  })
  it('takes only the scan, not what was typed before it', () => {
    const t = new Typing()
    type('hon', 120, t, 0)
    expect(type('8964000056080', 5, t, 5000)).toBe('8964000056080')
    expect(t.end(6000)).toBeNull()
  })
  it('forgets a scan that is long over', () => {
    const t = new Typing()
    ;[...'8964000056080'].forEach((c, i) => t.add(c, i * 5))
    expect(t.end(2000)).toBeNull()
  })
  it('takes a scan without Enter however late the page gets to it', () => {
    const t = new Typing()
    ;[...'8964000056080'].forEach((c, i) => t.add(c, i * 5))
    expect(t.end()).toBe('8964000056080'); expect(t.end()).toBeNull()
  })
})
