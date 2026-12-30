import { expect, test } from 'vitest'
import { findClients, type ClientOrder } from '../src/till/clients'
import type { Person } from '../src/till/engine'

const people: Person[] = [
  { id: 'a', number: 1001, accountNo: '1001', name: 'Zainab Qureshi', firstName: 'Zainab', lastName: 'Qureshi', company: '', phone: '0300 1110001', email: 'zq@example.com' },
  { id: 'b', number: 1002, accountNo: 'VIP-7', name: 'Hamza Butt', firstName: 'Hamza', lastName: 'Butt', company: 'Butt Traders', phone: '', mobile: '0321-4445566', email: '' },
  { id: 'c', number: 1010, accountNo: '1010', name: 'ali haider', firstName: 'ali', lastName: 'haider', company: 'Akbar Stores', phone: '0300 1110005', email: 'ali@example.com' },
]
const found = (text: string, order?: ClientOrder) => findClients(people, text, order).map((p) => p.id).join('')

test('the list is sorted by the heading that was clicked, and blanks come last', () => {
  expect(found('')).toBe('cba') // by name to begin with
  expect(found('', 'company')).toBe('cba')
  expect(found('', 'number')).toBe('acb')
  expect(found('', 'phone')).toBe('acb')
  expect(found('', 'email')).toBe('cab')
})

test('one box finds a name, a company, a customer number, a phone or an email', () => {
  expect(found('zain')).toBe('a')
  expect(found('HAIDER ali')).toBe('c')
  expect(found('akbar')).toBe('c')
  expect(found('traders')).toBe('b')
  expect(found('vip')).toBe('b')
  expect(found('1002')).toBe('b')
  expect(found('1010')).toBe('c')
  expect(found('03001110005')).toBe('c')
  expect(found('zq@')).toBe('a')
  expect(found('example')).toBe('ca')
  expect(found('nobody')).toBe('')
})

test('sorting by another heading does not change who is found', () => {
  for (const order of ['name', 'company', 'number', 'phone', 'email'] as const) { expect(found('butt', order)).toBe('b'); expect([...found('example', order)].sort().join('')).toBe('ac') }
})

test('a phone number is found however it is typed', () => {
  for (const typed of ['03214445566', '0321 4445566', '0321-444', '4445566', '(0321) 444-5566']) expect(found(typed)).toBe('b')
})

test('what begins with the letters comes alone', () => {
  const more: Person[] = [...people, { id: 'd', number: 1011, name: 'Shahzaib Khan', company: '', phone: '' }, { id: 'e', number: 1012, name: 'Rashid Ali', company: '', phone: '' }] as Person[]
  const of = (text: string) => findClients(more, text).map((p) => p.id).join('')
  expect(of('za')).toBe('a') // not Shahzaib
  expect(of('ha')).toBe('bc') // a last name counts as well, after the first names
  expect(of('khan')).toBe('d')
  expect(of('zaib')).toBe('d') // nothing begins with it, so the middle counts
})
