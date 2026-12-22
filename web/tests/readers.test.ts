import { describe, expect, it } from 'vitest'
import { deviceOf, freeName, lifeOf, nextAddress, place, placesToRead, pluggedIn, ranged, rangeName, sirenText, socketsOf, startPower, type Job } from '../src/office/Stock'

describe('the device of a reader', () => {
  it('names the device, its cable, its antennas and its range', () => {
    expect(deviceOf({ address: '192.168.0.178:4001', antennas: '1', power: 26 })).toEqual(['D2184B', 'Network cable, antenna 1, range Medium, 26 dBm'])
    expect(deviceOf({ address: 'COM3', antennas: '1,3', power: 30 })).toEqual(['D2184B', 'Serial cable, antennas 1, 3, range 30 dBm'])
  })
  it('gives every range its exact power', () => expect([20, 26, 33, 30].map(rangeName)).toEqual(['Near, 20 dBm', 'Medium, 26 dBm', 'Far, 33 dBm', '30 dBm']))
  it('says nothing about a range the reader keeps to itself', () => expect(deviceOf({ address: '192.168.0.178:4001', antennas: '1', power: 0 })[1]).toBe('Network cable, antenna 1'))
  it('does not call another make a D2184B', () => expect(deviceOf({ address: '', antennas: '1', power: 0 })).toEqual(['Another make of reader', 'Set up with a key']))
})

const reader = (jobs: Job[], more = {}) => ({ id: 'r1', name: 'Front', address: '192.168.0.178:4001', model: '', jobs, ...more })
const job = (number: number, purpose: string, tillId: string | null = null, power = 20): Job => ({ number, purpose, tillId, till: tillId && 'LHR till ' + tillId, power })

describe('antennas with a place of their own', () => {
  it('offers each antenna for reading stock, but not the gate and the trolley', () => expect(placesToRead([reader([job(1, 'till', '1'), job(2, 'till', '2'), job(3, 'stock'), job(4, 'door')])]).map((p) => [p.key, p.antenna, p.label]))
    .toEqual([['r1/1', 1, 'Front, antenna 1: LHR till 1'], ['r1/2', 2, 'Front, antenna 2: LHR till 2'], ['r1/3', 3, 'Front, antenna 3: Stock desk (admin)']]))
  it('offers a reader once when all its antennas do the same', () => {
    expect(placesToRead([reader([job(1, 'stock'), job(2, 'stock')])]).map((p) => [p.key, p.antenna, p.label])).toEqual([['r1', null, 'Front (D2184B)']])
    expect(placesToRead([reader([job(1, 'stock')], { address: '', model: 'U300' })])[0].label).toBe('Front (U300)')
    expect(placesToRead([reader([job(1, 'door')])])).toEqual([])
  })
  it('names a U300 and its antennas', () => {
    expect(deviceOf({ address: '', antennas: '1,2,8', power: 0, model: 'U300' })).toEqual(['U300', 'Set up with a key, antennas 1, 2, 8'])
    expect(deviceOf({ address: 'COM3', antennas: '1,4', power: 20, jobs: [job(1, 'till', '1', 20), job(4, 'door', null, 33)] })[1]).toBe('Serial cable, antennas 1, 4')
  })
  it('starts near at a counter and far at the gate', () => expect(['till', 'stock', 'door'].map(startPower)).toEqual([20, 26, 33]))
  it('gives an antenna a place, moves it and takes it away', () => {
    const one = place([], 2, 'till:7', true)
    expect(one).toEqual([{ number: 2, purpose: 'till', tillId: '7', power: 20 }])
    const two = place(one, 1, 'door', true)
    expect(two.map((j) => [j.number, j.purpose, j.tillId, j.power])).toEqual([[1, 'door', null, 33], [2, 'till', '7', 20]])
    expect(place([{ ...one[0], power: 24 }], 2, 'till:8', true)[0].power).toBe(24) // another till, the same range
    expect(place(two, 2, '', true).map((j) => j.number)).toEqual([1])
    expect(place([], 8, 'door', false)[0].power).toBe(0) // a reader that sends by itself sets its own range
  })
  it('never leaves one antenna without a range beside others that have one', () => expect(ranged([job(1, 'till', '1', 0), job(2, 'door', null, 30)]).map((j) => j.power)).toEqual([20, 30]))
})

describe('more antennas than one reader has', () => {
  const device = (id: string, jobs: Job[], more = {}) => ({ ...reader(jobs, more), id, active: true })
  it('counts used and free antennas of all readers that are on', () => {
    expect(socketsOf([])).toMatchObject({ all: 0, used: 0, free: 0 })
    expect(socketsOf([device('a', [job(1, 'till', '1')])])).toMatchObject({ all: 4, used: 1, free: 3 })
    const two = socketsOf([device('a', [1, 2, 3, 4].map((n) => job(n, 'till', String(n)))), device('b', [job(2, 'door')]), { ...device('c', [job(1, 'stock')]), active: false }])
    expect(two).toMatchObject({ all: 8, used: 5, free: 3 })
    expect(two.devices[1].sockets.map((s) => s.job?.purpose ?? 'free')).toEqual(['free', 'door', 'free', 'free'])
  })
  it('knows 8 or 4 antennas on a U300, and only the used ones of another make', () => {
    const at = (model: string) => socketsOf([device('u', [job(1, 'till', '1')], { address: '', model })])
    expect([at('U300').all, at('U300-4').all, at('').all]).toEqual([8, 4, 1])
    expect(deviceOf({ address: '', antennas: '1', power: 0, model: 'U300-4' })[0]).toBe('U300')
  })
  it('offers the next address nobody has', () => {
    expect(nextAddress([])).toBe('192.168.0.178:4001')
    expect(nextAddress(['192.168.0.178:4001'])).toBe('192.168.0.179:4001')
    expect(nextAddress(['192.168.0.178:4001', '192.168.0.180:4001', '192.168.0.179:4001', 'COM3'])).toBe('192.168.0.181:4001')
    const high = Array.from({ length: 77 }, (_, i) => `192.168.0.${178 + i}:4001`)
    expect(high.at(-1)).toBe('192.168.0.254:4001')
    expect(nextAddress(high)).toBe('192.168.0.177:4001')
    const all = Array.from({ length: 253 }, (_, i) => nextAddress([...high, ...Array.from({ length: i }, (_, k) => `192.168.0.${177 - k}:4001`)]))
    expect(all).not.toContain('192.168.0.1:4001') // usually the router
  })
  it('knows which sockets have an antenna, and says nothing when nobody measured', () => {
    const state = { kind: 'on' as const, text: '', missing: [2], plugged: [1, 3] }
    expect([1, 2, 3, 4].map((n) => pluggedIn({ state }, n))).toEqual([true, false, true, false])
    expect(pluggedIn({ state: { ...state, plugged: null } }, 2)).toBe(false)
    expect(pluggedIn({ state: { ...state, plugged: null } }, 1)).toBe(null)
    expect([pluggedIn({ state: null }, 1), pluggedIn(undefined, 1)]).toEqual([null, null])
  })
  it('says whether a device is connected, also one that sends by itself', () => {
    const now = Date.parse('2026-12-21T10:00:00Z'), u300 = { active: true, address: '', state: null, lastSeenAt: null as string | null }
    const at = (lastSeenAt: string | null) => lifeOf({ ...u300, lastSeenAt }, now)
    expect(at(null)).toMatchObject({ kind: 'bad', text: 'Not connected yet' })
    expect(at('2026-12-21T09:59:00Z')).toMatchObject({ kind: 'good', text: 'Connected' })
    expect(at('2026-12-21T09:00:00Z')).toMatchObject({ kind: 'warn', text: 'Nothing now' })
    expect(lifeOf({ ...u300, active: false }, now)).toBe(null)
    const cable = (state: { kind: 'connecting' | 'on' | 'problem'; text: string } | null) => lifeOf({ active: true, address: '192.168.0.178:4001', state, lastSeenAt: null }, now)
    expect(cable({ kind: 'on', text: 'Connected. Firmware 6.9.' })).toEqual({ kind: 'good', text: 'Connected', note: 'Firmware 6.9.' })
    expect(cable({ kind: 'problem', text: 'Nothing answers.' })).toEqual({ kind: 'bad', text: 'Not connected', note: 'Nothing answers.' })
    expect(cable(null)?.text).toBe('Connecting…')
  })
  it('names the ports of the alarm', () => expect([34, 3, 4, 0].map(sirenText)).toEqual(['Alarm on ports 3 and 4', 'Alarm on port 3 (GPIO3)', 'Alarm on port 4 (GPIO4)', 'Alarm on the screens only']))
  it('gives each reader a name of its own', () => {
    expect(freeName('Shared reader', [])).toBe('Shared reader')
    expect(freeName('Shared reader', ['Shared reader', 'Shared reader 2'])).toBe('Shared reader 3')
  })
})
