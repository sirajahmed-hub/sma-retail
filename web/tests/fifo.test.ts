import { describe, expect, it } from 'vitest'
import { olderText } from '../src/lib/levels'

describe('where new stock goes on the shelf', () => {
  it('says nothing when the shelf is empty', () => expect(olderText({ older: 0, later: 0, since: null })).toBe(''))
  it('keeps the older ones in front', () => expect(olderText({ older: 20_000, later: 0, since: '2026-12-19' })).toBe('Already there: 20, the oldest from 19 Dec 2026. Put those in front, and the new ones behind.'))
  it('does not make up a date it does not know', () => expect(olderText({ older: 618_500, later: 0, since: null })).toBe('Already there: 618.5. Put those in front, and the new ones behind.'))
  it('puts new stock in front when it expires first', () => expect(olderText({ older: 0, later: 20_000, since: '2026-12-19' })).toBe('The new ones expire before the 20 already there. Put the new ones in front.'))
  it('puts new stock in the middle when its date is in the middle', () => expect(olderText({ older: 12_000, later: 8_000, since: '2026-12-19' })).toBe('Put the 12 that expire first in front, then the new ones, then the other 8.'))
})
