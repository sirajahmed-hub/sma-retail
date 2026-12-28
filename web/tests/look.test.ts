import { describe, expect, it } from 'vitest'
import { lookFor, named } from '../src/till/look'

const item = (name: string, sku: string, dept = 'Edible Grocery', label = '', barcode: string | null = null, supplier = 'Punjab Foods') => ({ name, sku, dept, label, barcode, supplier })
const goods = [
  item("Young's Ranch Sauce", 'YNG-RANCH-275', 'Edible Grocery', '275 ml'), item('Dawn Vegetable Samosa', 'DWN-VSAM-480', 'Frozen', '480 g, 32 pieces'), item('National Chaat Masala', 'NAT-CHAAT-50', 'Edible Grocery', '50 g', '8964000121234'),
  item('Sabroso Shami Kabab', 'SAB-SHAMI-720', 'Frozen'), item('Sabroso Chicken Samosa', 'SAB-SAM-1KG', 'Frozen'), item('Safeguard Pure White Plus Soap', 'SFG-WHITE-168', 'Health & Beauty', '168 g', '012345678905', 'HomeCare Distributors'), item('Dayfresh Milk', 'DAY-MILK', 'Dairy'), item('Blue Band Margarine', 'BLU-BAND', 'Dairy'),
]
const found = (text: string) => lookFor(goods, text).map((g) => g.name)

describe('Look For in Find Item', () => {
  it('gives what begins with the letters, and nothing with them in the middle', () => {
    expect(found('sa')).toEqual(['Sabroso Chicken Samosa', 'Sabroso Shami Kabab', 'Safeguard Pure White Plus Soap'])
    expect(found('SAF')).toEqual(['Safeguard Pure White Plus Soap'])
    expect(found('da')).toEqual(['Dawn Vegetable Samosa', 'Dayfresh Milk'])
  })
  it('goes on to the other words when no name begins with it', () => {
    expect(found('sauce')).toEqual(["Young's Ranch Sauce"])
    expect(found('samosa')).toEqual(['Dawn Vegetable Samosa', 'Sabroso Chicken Samosa'])
    expect(found('sabroso sam')).toEqual(['Sabroso Chicken Samosa'])
    expect(found('sabroso sa')).toEqual(['Sabroso Chicken Samosa']) // each word is one of its own
  })
  it('finds by SKU, barcode, department and supplier in the same box', () => {
    expect(found('sfg-w')).toEqual(['Safeguard Pure White Plus Soap'])
    expect(found('8964000121234')).toEqual(['National Chaat Masala'])
    expect(found('0012345678905')).toEqual(['Safeguard Pure White Plus Soap']) // written with a 0 in front
    expect(found('121234')).toEqual(['National Chaat Masala'])
    expect(found('dairy')).toEqual(['Blue Band Margarine', 'Dayfresh Milk'])
    expect(found('frozen dawn')).toEqual(['Dawn Vegetable Samosa'])
    expect(found('homecare')).toEqual(['Safeguard Pure White Plus Soap'])
    expect(found('zzz')).toEqual([])
  })
  it('shows all of them by name when nothing is typed', () => {
    expect(found('  ')[0]).toBe('Blue Band Margarine'); expect(found('')).toHaveLength(goods.length)
  })
  it('puts a name typed at the till straight into the sale only when it can be one item', () => {
    expect(named(goods, 'ranch sauce').map((g) => g.sku)).toEqual(['YNG-RANCH-275'])
    expect(named(goods, 'sa').length).toBeGreaterThan(1)
    expect(named(goods, 'dairy')).toEqual([]); expect(named(goods, ' ')).toEqual([])
  })
})
