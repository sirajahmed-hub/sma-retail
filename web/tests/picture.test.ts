import { expect, test } from 'vitest'
import { readdirSync, statSync } from 'node:fs'
import { MOST_PICTURE, pictureProblem } from '../src/lib/picture'

test('a picture of an item is a JPG, PNG or WebP of at most 5 KB', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) expect(pictureProblem({ size: MOST_PICTURE, type })).toBe('')
  expect(pictureProblem({ size: MOST_PICTURE + 1, type: 'image/jpeg' })).toBe('It is 6 KB. At most 5 KB is taken.')
  expect(pictureProblem({ size: 100_497, type: 'image/jpeg' })).toBe('It is 99 KB. At most 5 KB is taken.')
  expect(pictureProblem({ size: 3_355_443, type: 'image/jpeg' })).toBe('It is 3.2 MB. At most 5 KB is taken.')
  for (const type of ['image/gif', 'image/svg+xml', 'application/pdf', '']) expect(pictureProblem({ size: 1000, type })).toBe('It is not a JPG, PNG or WebP picture.')
})

test('the sample pictures keep to the limit', () => {
  const folder = '../sample-items/pictures/', files = readdirSync(folder)
  expect(files).toHaveLength(30)
  expect(files.filter((f) => pictureProblem({ size: statSync(folder + f).size, type: 'image/jpeg' }))).toEqual([])
})
