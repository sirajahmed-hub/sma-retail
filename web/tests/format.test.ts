import { expect, it } from 'vitest'
import { pageNumbers } from '../src/lib/format'

it('shows the first, the last and the near pages of a long list', () => {
  const shown = (page: number, pages: number) => pageNumbers(page, pages).map((p) => (p === null ? '…' : p + 1)).join(' ')
  expect(shown(0, 1)).toBe('1')
  expect(shown(0, 4)).toBe('1 2 3 4')
  expect(shown(0, 13)).toBe('1 2 3 4 … 13')
  expect(shown(6, 13)).toBe('1 … 6 7 8 … 13')
  expect(shown(12, 13)).toBe('1 … 10 11 12 13')
  for (let pages = 1; pages < 30; pages++) for (let page = 0; page < pages; page++) {
    const list = pageNumbers(page, pages).filter((p) => p !== null)
    expect(list).toEqual([...new Set(list)].sort((a, b) => a - b))
    expect([list[0], list.at(-1), list.includes(page)]).toEqual([0, pages - 1, true])
  }
})
