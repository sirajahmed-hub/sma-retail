import { expect, test } from 'vitest'
import { findClients, type ClientWay } from '../src/till/clients'
import type { Person } from '../src/till/engine'

const people: Person[] = [
  { id: 'a', number: 1001, accountNo: '1001', name: 'Zainab Qureshi', firstName: 'Zainab', lastName: 'Qureshi', company: '', phone: '0300 1110001', email: 'zq@example.com' },
  { id: 'b', number: 1002, accountNo: 'VIP-7', name: 'Hamza Butt', firstName: 'Hamza', lastName: 'Butt', company: 'Butt Traders', phone: '', mobile: '0321-4445566', email: '' },
  { id: 'c', number: 1010, accountNo: '1010', name: 'ali haider', firstName: 'ali', lastName: 'haider', company: 'Akbar Stores', phone: '0300 1110005', email: 'ali@example.com' },
]
const ids = (way: ClientWay, text = '') => findClients(people, way, text).map((p) => p.id).join('')

test('the list is sorted by what is searched in, and blanks come last', () => {
  expect(ids('name')).toBe('cba')
  expect(ids('company')).toBe('cba')
  expect(ids('number')).toBe('acb')
  expect(ids('phone')).toBe('acb')
  expect(ids('email')).toBe('cab')
})

test('each key looks in its own column', () => {
  expect(ids('company', 'butt')).toBe('b')
  expect(ids('company', 'hamza')).toBe('')
  expect(ids('number', 'vip')).toBe('b')
  expect(ids('number', '1002')).toBe('b')
  expect(ids('email', 'example')).toBe('ca')
  expect(ids('phone', 'ali')).toBe('')
})

test('a phone number is found however it is typed', () => {
  for (const typed of ['03214445566', '0321 4445566', '0321-444', '4445566']) expect(ids('phone', typed)).toBe('b')
})

test('Name, where the window starts, also takes a company, a number or a phone', () => {
  expect(ids('name', 'traders')).toBe('b')
  expect(ids('name', '03001110005')).toBe('c')
  expect(ids('name', '1010')).toBe('c')
  expect(ids('name', 'HAIDER ali')).toBe('c')
})

test('what begins with the letters comes alone', () => {
  const more: Person[] = [...people, { id: 'd', number: 1011, name: 'Shahzaib Khan', company: '', phone: '' }, { id: 'e', number: 1012, name: 'Rashid Ali', company: '', phone: '' }] as Person[]
  const of = (text: string) => findClients(more, 'name', text).map((p) => p.id).join('')
  expect(of('za')).toBe('a') // not Shahzaib
  expect(of('ha')).toBe('cb') // a last name counts as well
  expect(of('khan')).toBe('d')
  expect(of('zaib')).toBe('d') // nothing begins with it, so the middle counts
})
