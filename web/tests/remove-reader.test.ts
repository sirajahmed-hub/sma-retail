import { describe, expect, it } from 'vitest'
import { removing } from '../src/office/Stock'

describe('what is said before a reader is removed', () => {
  const till = (name: string) => ({ purpose: 'till', till: name })
  it('names every place that stops, once', () =>
    expect(removing({ address: '192.168.0.179:4001', active: true, state: { kind: 'problem' }, jobs: [till('LHR till 2'), till('LHR till 2')] })).toBe('LHR till 2 will not read tags with it any more.'))
  it('warns when it is working at this moment', () =>
    expect(removing({ address: '192.168.0.178:4001', active: true, state: { kind: 'on' }, jobs: [till('LHR till 2'), till('LHR till 1'), { purpose: 'door', till: null }] })).toBe('This reader is connected and working now. LHR till 2, LHR till 1 and Gate alarm will not read tags with it any more.'))
  it('says that the key of a reader that sends by itself stops', () =>
    expect(removing({ address: '', active: true, state: null, jobs: [till('LHR till 1')] })).toContain('Its key stops working.'))
})
