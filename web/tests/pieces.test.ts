import { describe, expect, it } from 'vitest'
import { epcsIn, itemsNear, MOST, nextNumber, piecesBody, piecesIn, piecesMissing, tagsMissing, toName } from '../src/lib/pieces'

describe('the items near the reader', () => {
  const tag = (epc: string, variantId: string | null, name = '') => ({ epc, variantId, sku: variantId && variantId.toUpperCase(), name: name || null, label: '' })
  it('puts the tags of one item together, the most tags first', () => {
    const near = itemsNear([tag('E1', 'a', 'Tea'), tag('E2', 'b', 'Jam'), tag('E3', 'b', 'Jam'), tag('E4', 'c', 'Honey')])
    expect(near.map((x) => [x.name, x.sku, x.epcs])).toEqual([['Jam', 'B', ['E2', 'E3']], ['Honey', 'C', ['E4']], ['Tea', 'A', ['E1']]])
  })
  it('leaves out a tag that belongs to no item', () => {
    expect(itemsNear([tag('E1', null)])).toEqual([])
    expect(itemsNear([tag('E1', null), tag('E2', 'a', 'Tea')]).map((x) => x.id)).toEqual(['a'])
    expect(itemsNear([])).toEqual([])
  })
})

describe('entering many pieces at once', () => {
  it('counts pieces only for whole quantities of things that are not weighed', () => {
    expect(piecesIn(50_000)).toBe(50)
    expect(piecesIn(1_500)).toBe(0)
    expect(piecesIn(2_000, true)).toBe(0)
    expect(piecesIn(null)).toBe(0)
  })
  it('asks for fifty EPCs when nothing was read', () => {
    expect(piecesBody([], 50, 'give')).toEqual({ pieces: [], make: 50 })
  })
  it('keeps the EPCs that were read and asks for the rest', () => {
    const epc = 'E28011700000020A1B2C3D4E'
    expect(piecesBody([{ epc: '', serial: '' }, { epc, serial: '' }], 3, 'give')).toEqual({ pieces: [{ epc, serial: null }], make: 2 })
  })
  it('sends nothing when it is switched off, or for more than the server takes', () => {
    expect(piecesBody([{ epc: 'E28011700000020A1B2C3D4E', serial: '' }], 3, 'none')).toEqual({ pieces: [], make: 0 })
    expect(piecesBody([], MOST + 1, 'give')).toEqual({ pieces: [], make: 0 })
  })
  it('makes no EPC for stock that came with the company\'s tags, and says how many are not read yet', () => {
    const epc = 'E28011700000020A1B2C3D4E', rows = [{ epc, serial: '' }, { epc: '', serial: '' }]
    expect(piecesBody(rows, 3, 'read')).toEqual({ pieces: [{ epc, serial: null }], make: 0 })
    expect(tagsMissing(rows, 3, 'read')).toBe(2)
    expect(tagsMissing(rows, 3, 'give')).toBe(0)
  })
  it('finds the EPCs in a file from a handheld', () => {
    expect(epcsIn('No,EPC,RSSI,Count\r\n1,"E280 1170 0000 020A 1B2C 3D4E",-51,3\r\n2,e28011700000020a1b2c3d4f,-60,1\r\n3,E28011700000020A1B2C3D4F,-61,9')).toEqual(['E28011700000020A1B2C3D4E', 'E28011700000020A1B2C3D4F'])
    expect(epcsIn('E28011700000020A1B2C3D4E E28011700000020A1B2C3D4F')).toHaveLength(2)
    expect(epcsIn('')).toEqual([])
  })
  it('leaves out lines past the quantity', () => {
    expect(piecesBody([{ epc: '', serial: 'A1' }, { epc: '', serial: 'A2' }], 1, 'give')).toEqual({ pieces: [{ epc: null, serial: 'A1' }], make: 0 })
  })
  it('knows when a serial number is still missing', () => {
    expect(piecesMissing([{ epc: '', serial: 'A1' }], 2)).toBe(true)
    expect(piecesMissing([{ epc: '', serial: 'A1' }, { epc: '', serial: 'A2' }], 2)).toBe(false)
  })
  it('numbers the rest in order', () => {
    expect(nextNumber('SN-0099')).toBe('SN-0100')
    expect(nextNumber('999')).toBe('1000')
    expect(nextNumber('ABC')).toBe(null)
  })

  it('asks which pieces leave only when some stay', () => {
    expect(toName(20, 5_000, 15_000)).toBe(5)
    expect(toName(20, 20_000, 0)).toBe(0) // all of them leave, so every tag does
    expect(toName(20, 5_000, 25_000)).toBe(0) // the pieces without a tag can have been the ones
    expect(toName(20, 5_000, 17_000)).toBe(3)
    expect(toName(37, 1_000, 34_000)).toBe(1) // never more than leave, also when the tags were too many before
    expect(toName(0, 5_000, 15_000)).toBe(0)
    expect(toName(20, 500, 19_500)).toBe(0)
  })
})
