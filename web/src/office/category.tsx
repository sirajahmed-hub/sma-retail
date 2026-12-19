import type { CSSProperties, ReactNode } from 'react'
import { Thumb } from './CheckStock'

export type Category = { id: string; name: string; colour: string; products: number }
const paint = (colour?: string) => (colour ? { '--c': colour } as CSSProperties : undefined)

/** A category in its own colour, the same one its button has at the till. */
export function CategoryTag({ name, categories }: { name: string; categories?: Category[] }) {
  return <span className="cat" style={paint(categories?.find((c) => c.name === name)?.colour)}>{name}</span>
}

/** Choosing a category. An ordinary list underneath, so keys and screen readers work; browsers that cannot colour a list show it plain. */
export function CategorySelect({ value, onChange, categories, all, label }: { value: string; onChange: (id: string) => void; categories: Category[] | undefined; all?: string; label?: string }) {
  return (
    <select className="input cat-pick" aria-label={label} value={value} style={paint(categories?.find((c) => c.id === value)?.colour)} onChange={(e) => onChange(e.target.value)}>
      {all !== undefined && <option value="">{all}</option>}
      {categories?.map((c) => <option key={c.id} value={c.id} style={paint(c.colour)}>{c.name}</option>)}
    </select>
  )
}

/** An item's name beside its photo, so a long list is easier to scan. */
export function ItemCell({ id, photo, name, sub, category, categories }: { id: string; photo: string | null; name: string; sub: ReactNode; category: string; categories?: Category[] }) {
  return <div className="item-cell"><Thumb id={id} at={photo} name={name} colour={categories?.find((c) => c.name === category)?.colour} /><div><span className="strong">{name}</span><div className="sub">{sub}</div></div></div>
}
