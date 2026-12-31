// Money is always integer centavos. Never floats in storage or arithmetic.

const peso = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** 1240000 -> "₱12,400.00"; -500 -> "-₱5.00" */
export function formatPeso(centavos: number): string {
  const s = peso.format(Math.abs(centavos) / 100)
  return centavos < 0 ? `-${s}` : s
}

/** "+₱5.00" / "-₱5.00" for entry rows. */
export function formatSigned(centavos: number): string {
  return centavos > 0 ? `+${formatPeso(centavos)}` : formatPeso(centavos)
}

/**
 * Parses what someone typed ("12,400.5", "₱ 300", "1000") into centavos.
 * Returns null for anything that isn't a positive amount with at most 2 decimals.
 */
export function parsePeso(input: string): number | null {
  const s = input.replace(/[₱,\s]/g, '')
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null
  const [whole, frac = ''] = s.split('.')
  const centavos = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
  if (!Number.isSafeInteger(centavos) || centavos <= 0) return null
  return centavos
}

/** Centavos -> plain editable text, e.g. 1240050 -> "12400.50". */
export function centavosToInput(centavos: number): string {
  return `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`
}
