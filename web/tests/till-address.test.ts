import { expect, test } from 'vitest'
import { tillAddresses } from '../src/lib/till-address'

const net = ['https://192.168.0.5:5443', 'https://192.168.1.10:5443']

test('an office on this computer shows the addresses for the others, never localhost', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]'])
    expect(tillAddresses({ hostname, origin: `http://${hostname}:5280` }, net)).toEqual(['https://192.168.0.5:5443/till', 'https://192.168.1.10:5443/till'])
})

test('an office opened from elsewhere shows its own address', () => {
  expect(tillAddresses({ hostname: 'shop.example.com', origin: 'https://shop.example.com' }, net)).toEqual(['https://shop.example.com/till'])
})

test('there is none while the system is not open to the network', () => {
  expect(tillAddresses({ hostname: 'localhost', origin: 'http://localhost:5280' }, [])).toEqual([])
})
