import { describe, expect, it } from 'vitest'
import { cleanEpc } from '../src/lib/epc'
import { code128, code39, ean13, isEan13 } from '../src/lib/barcode'
import { cleanCode, otherWriting, scaleLabel } from '../src/lib/codes'

const widths = (s: string) => [...s].reduce((a, b) => a + Number(b), 0)

/** A small scanner: turns bars back into text, without using the encoder's own table order. */
function scan128(bars: string) {
  const symbols = bars.slice(0, -7).match(/.{6}/g)!
  const all = new Map<string, number>()
  for (let v = 0; v < 95; v++) { const s = code128(String.fromCharCode(32 + v) + 'x')!.slice(6, 12); all.set(s, v) }
  for (let v = 0; v < 100; v++) all.set(code128(String(v).padStart(2, '0'))!.slice(6, 12), v)
  return symbols.map((s) => all.get(s))
}

it('knows a 12-digit barcode with and without the 0 in front', () => {
  expect(otherWriting('0788821012029')).toBe('788821012029')
  expect(otherWriting('788821012029')).toBe('0788821012029')
  for (const c of ['8964001242567', '00788821012029', 'BBD-NUG-832', '12345678', '']) expect(otherWriting(c)).toBe('')
})

describe('barcodes', () => {
  it('has a different pattern of the right width for every Code 128 symbol', () => {
    const seen = new Set<string>()
    for (let v = 0; v < 100; v++) { const s = code128(String(v).padStart(2, '0'))!.slice(6, 12); expect(widths(s)).toBe(11); seen.add(s) }
    expect(seen.size).toBe(100)
  })
  it('matches a published example', () => {
    // "PJJ123C" from the Code 128 article: start B, 48 42 42 17 18 19 35, check 55, stop
    const bars = code128('PJJ123C')!
    expect(bars.slice(0, 6)).toBe('211214')
    expect(bars.endsWith('2331112')).toBe(true)
    expect(scan128(bars).slice(1, 8)).toEqual([48, 42, 42, 17, 18, 19, 35])
    const check = (104 + 48 * 1 + 42 * 2 + 42 * 3 + 17 * 4 + 18 * 5 + 19 * 6 + 35 * 7) % 103
    expect(scan128(bars)[8]).toBe(check)
  })
  it('knows a right and a wrong EAN-13', () => {
    expect(isEan13('4006381333931')).toBe(true)
    expect(isEan13('4006381333932')).toBe(false)
    expect(widths(ean13('4006381333931')!)).toBe(95)
    expect(ean13('4006381333932')).toBeNull()
  })
  it('draws EAN-13 the way the standard does', () => {
    // 5901234123457, the usual textbook example, as black (1) and white (0) modules
    const bits = [...ean13('5901234123457')!].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')
    expect(bits).toBe('10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101')
  })
  it('draws Code 39 the way the standard does', () => {
    // Each character is nine elements, three of them wide, with a narrow space between characters.
    const all = [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%'].map((c) => code39(c)!.slice(10, 19))
    expect(new Set(all).size).toBe(43)
    for (const a of all) expect([...a].filter((w) => w === '3')).toHaveLength(3)
    // "*A*" from the Code 39 article: the star is a narrow bar, wide space, narrow bar, narrow space, wide, narrow, wide, narrow, narrow.
    expect(code39('A')).toBe('131131311' + '1' + '311113113' + '1' + '131131311')
    expect(code39('RP-1001')).not.toBeNull()
    expect(code39('small')).toBeNull()
  })
  it('takes the stars off a Code 39 scan, and leaves other codes alone', () => {
    expect([cleanCode('*tea-50*'), cleanCode(' tea-50 '), cleanCode('3*tea'), cleanCode('*')]).toEqual(['TEA-50', 'TEA-50', '3*TEA', '*'])
  })
  it('reads the example scale label from the Retail Plus guide’s layout', () => {
    expect(scaleLabel('204711087651')).toEqual({ code: '04711', price: 8765 })
    expect(scaleLabel('0204711087651')).toEqual({ code: '04711', price: 8765 })
    for (const not of ['204711087650', '4006381333931', '20471108765', 'ABC']) expect(scaleLabel(not)).toBeNull()
  })
  it('refuses text it cannot draw', () => { expect(code128('')).toBeNull(); expect(code128('چائے')).toBeNull(); expect(code128('x'.repeat(41))).toBeNull() })
  it('reads tags however they are written', () => {
    expect(cleanEpc('30 34 f0 00 00 00 00 00 00 00 00 1a')).toBe('3034F000000000000000001A')
    expect(cleanEpc('3034F00000000000000000')).toBeNull()
    expect(cleanEpc('8901234567890')).toBeNull()
    expect(cleanEpc('TSH-WH-M')).toBeNull()
  })
})
