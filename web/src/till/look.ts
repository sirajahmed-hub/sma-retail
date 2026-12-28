import { cleanCode, otherWriting } from '../lib/codes'
import { begins, best, wordsOf } from '../lib/look'
import type { Good } from './engine'

type Named = Pick<Good, 'name' | 'label' | 'sku' | 'barcode' | 'dept' | 'supplier'>
const up = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare
const byName = <T extends Named>(a: T, b: T) => up(a.name, b.name) || up(a.label, b.label) || up(a.sku, b.sku)

/**
 * One box for everything: name, SKU, barcode, department and supplier, sorted by name.
 * "sa" gives Sabroso and Safeguard and not every item with "sa" somewhere in it, and "sauce" still finds Ranch Sauce.
 */
export function lookFor<T extends Named>(goods: T[], text: string): T[] {
  const code = cleanCode(text), other = otherWriting(code), exact = code ? goods.filter((g) => g.sku.toUpperCase() === code || (!!g.barcode && (g.barcode.toUpperCase() === code || g.barcode === other))) : []
  return [...(exact.length ? exact : best(goods, text, (g) => [g.name, g.sku, g.barcode], [(g) => [g.name, g.label], (g) => [g.dept, g.supplier, g.name]], (g) => [g.name, g.label, g.sku, g.barcode, g.dept, g.supplier]))].sort(byName)
}

/** The items a typed name can mean when it is entered straight into the sale. */
export const named = <T extends Named>(goods: T[], text: string): T[] => { const typed = wordsOf(text); return typed.length ? goods.filter((g) => begins(typed, `${g.name} ${g.label}`)) : [] }
