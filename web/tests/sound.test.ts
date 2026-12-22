import { describe, expect, it } from 'vitest'
import { BULK, bulkStarts } from '../src/lib/sound'

describe('the beep of a bulk read', () => {
  it('comes once, however long the tags keep coming', () => {
    const starts = bulkStarts()
    expect(Array.from({ length: 40 }, (_, i) => starts(i * 300)).filter(Boolean)).toHaveLength(1)
  })
  it('comes again for what is laid down later', () => {
    const starts = bulkStarts()
    expect([starts(0), starts(500), starts(500 + BULK + 1), starts(3000)]).toEqual([true, false, true, false])
  })
})
