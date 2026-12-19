import { describe, expect, it } from 'vitest'
import { levelMark, stillSeen } from '../src/lib/levels'

const limits = { critical: 3000, low: 10_000, high: 500_000 }
describe('when stock is low or high', () => {
  it('is low below ten, critical below three, and out at nothing', () => {
    expect([12_000, 10_000, 9_000, 3_000, 2_000, 0, -1_000].map((n) => levelMark(n, 0, limits))).toEqual(['', '', 'low', 'low', 'critical', 'out', 'out'])
  })
  it('is also low at the reorder level of the item itself', () => {
    expect(levelMark(40_000, 40_000, limits)).toBe('low')
    expect(levelMark(41_000, 40_000, limits)).toBe('')
  })
  it('is too much above the high limit, unless that is switched off', () => {
    expect(levelMark(500_000, 0, limits)).toBe('')
    expect(levelMark(501_000, 0, limits)).toBe('high')
    expect(levelMark(501_000, 0, { ...limits, high: 0 })).toBe('')
  })
  it('forgets what is over, so it is told again when it comes back', () => {
    expect(stillSeen(['low:a', 'low:b'], [{ key: 'low:b' }, { key: 'low:c' }])).toEqual(['low:b'])
  })
})
