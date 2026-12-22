import { expect, it } from 'vitest'
import { readersElsewhere, tillsElsewhere } from '../src/office/Stock'

it('names the tills of the other stores, and leaves out stores without one', () => {
  const till = (name: string, storeId: string) => ({ id: name, name, storeId })
  const stores = [{ id: 'l', name: 'Lahore' }, { id: 'i', name: 'Islamabad' }, { id: 'k', name: 'Karachi' }]
  expect(tillsElsewhere([till('LHR till 1', 'l'), till('LHR till 2', 'l'), till('ISB till 1', 'i')], stores, 'l')).toEqual([{ store: 'Islamabad', tills: 'ISB till 1' }])
  expect(tillsElsewhere([till('LHR till 1', 'l'), till('LHR till 2', 'l')], stores, 'i')).toEqual([{ store: 'Lahore', tills: 'LHR till 1, LHR till 2' }])
})

it('tells which readers a page for one store leaves out', () => {
  const stores = [{ id: 'l', name: 'Lahore' }, { id: 'i', name: 'Islamabad' }]
  const readers = [{ name: 'ISB till 1 reader', storeId: 'i' }]
  expect(readersElsewhere(readers, stores, 'l')).toEqual([{ store: 'Islamabad', names: '"ISB till 1 reader"', many: false }])
  expect(readersElsewhere(readers, stores, 'i')).toEqual([])
  expect(readersElsewhere(readers, stores, '')).toEqual([])
  expect(readersElsewhere([...readers, { name: 'Door', storeId: 'i' }], stores, 'l')[0]).toMatchObject({ names: '"ISB till 1 reader" and "Door"', many: true })
})
