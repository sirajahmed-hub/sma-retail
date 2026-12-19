import { describe, expect, it } from 'vitest'
import { pairing } from '../src/lib/handheld'

describe('the QR code for the C72 app', () => {
  const code = 'AB'.repeat(32)
  it('has the code of the certificate and every address', () => {
    expect(pairing({ on: true, code, urls: ['https://192.168.1.5:5443', 'https://10.0.0.2:5443'] })).toBe(`sma-retail|${code}|https://192.168.1.5:5443|https://10.0.0.2:5443`)
  })
  it('is not shown without an address or a code', () => {
    expect(pairing({ on: false, code: null, urls: [] })).toBe('')
    expect(pairing({ on: true, code, urls: [] })).toBe('')
    expect(pairing({ on: true, code: null, urls: ['https://192.168.1.5:5443'] })).toBe('')
  })
})
