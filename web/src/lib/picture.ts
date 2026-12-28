/** The longest side of an item's picture, in points. Only this small copy is kept. */
export const THUMB = 96
/** The biggest file that is taken as the picture of an item, and the most that is kept of one: 5 KB, as Windows counts them. */
export const MOST_PICTURE = 5 * 1024
export const PICTURE_TYPES = 'image/jpeg,image/png,image/webp'
export const PICTURE_RULE = 'JPG, PNG or WebP, at most 5 KB'
export const PICTURE_TIP = 'Make it smaller first. About 150 × 150 pixels fits in 5 KB.'

/** Why a file cannot be the picture of an item, or nothing. */
export function pictureProblem(f: { size: number; type: string }): string {
  if (!PICTURE_TYPES.split(',').includes(f.type)) return `It is not a JPG, PNG or WebP picture.`
  if (f.size > MOST_PICTURE) return `It is ${f.size < 1024 * 1024 ? `${Math.ceil(f.size / 1024)} KB` : `${(f.size / 1024 / 1024).toFixed(1)} MB`}. At most 5 KB is taken.`
  return ''
}
