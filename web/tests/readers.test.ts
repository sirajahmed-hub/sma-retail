import { describe, expect, it } from 'vitest'
import { deviceOf, rangeName } from '../src/office/Stock'

describe('the device of a reader', () => {
  it('names the device, its cable, its antennas and its range', () => {
    expect(deviceOf({ address: '192.168.0.178:4001', antennas: '1', power: 26 })).toEqual(['D2184B', 'Network cable, antenna 1, range Medium, 26 dBm'])
    expect(deviceOf({ address: 'COM3', antennas: '1,3', power: 30 })).toEqual(['D2184B', 'Serial cable, antennas 1, 3, range 30 dBm'])
  })
  it('gives every range its exact power', () => expect([20, 26, 33, 30].map(rangeName)).toEqual(['Near, 20 dBm', 'Medium, 26 dBm', 'Far, 33 dBm', '30 dBm']))
  it('says nothing about a range the reader keeps to itself', () => expect(deviceOf({ address: '192.168.0.178:4001', antennas: '1', power: 0 })[1]).toBe('Network cable, antenna 1'))
  it('does not call another make a D2184B', () => expect(deviceOf({ address: '', antennas: '1', power: 0 })).toEqual(['Another make of reader', 'Set up with a key']))
})
