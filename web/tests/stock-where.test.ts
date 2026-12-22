import { describe, expect, it } from 'vitest'
import { stockWhere } from '../src/office/Inventory'

describe('the stock shown inside an item', () => {
  const stores = [{ id: 'l', name: 'Lahore', onHand: 400_000 }, { id: 'i', name: 'Islamabad', onHand: 151_000 }]
  it('says of which store it is, and what there is in all', () => {
    expect(stockWhere(stores, 'l')).toEqual({ label: 'In Stock at Lahore', note: '551 in all stores' })
    expect(stockWhere(stores, '')).toEqual({ label: 'In Stock in all stores', note: 'Lahore: 400; Islamabad: 151' })
  })
  it('does not speak of stores where there is only one', () => expect(stockWhere(stores.slice(0, 1), 'l')).toEqual({ label: 'In Stock', note: '' }))
})
