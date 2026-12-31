// Entry dates are plain 'YYYY-MM-DD' strings in Asia/Manila. We never pass them
// through a JS Date in UTC, so nothing can slip to the wrong day or quarter.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Today's date in the Philippines, as 'YYYY-MM-DD'. */
export function todayManila(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** '2027-03-12' -> '12 Mar 2027' */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

/** A timestamp (e.g. created_at) shown in Manila time: '12 Mar 2027, 3:05 PM'. */
export function formatTimestamp(iso: string): string {
  const t = new Date(iso)
  const day = formatDay(todayManila(t))
  const time = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }).format(t)
  return `${day}, ${time}`
}

export interface Quarter {
  year: number
  q: 1 | 2 | 3 | 4
}

export function quarterOf(date: string): Quarter {
  const [y, m] = date.split('-').map(Number)
  return { year: y, q: (Math.floor((m - 1) / 3) + 1) as Quarter['q'] }
}

export function quarterKey({ year, q }: Quarter): string {
  return `${year}-Q${q}`
}

export function parseQuarterKey(key: string): Quarter | null {
  const m = /^(\d{4})-Q([1-4])$/.exec(key)
  return m ? { year: Number(m[1]), q: Number(m[2]) as Quarter['q'] } : null
}

/** First and last day of a quarter, inclusive. */
export function quarterRange({ year, q }: Quarter): { start: string; end: string } {
  const startMonth = (q - 1) * 3 + 1
  const endMonth = startMonth + 2
  const lastDay = [31, 30, 30, 31][q - 1]
  const pad = (n: number) => String(n).padStart(2, '0')
  return { start: `${year}-${pad(startMonth)}-01`, end: `${year}-${pad(endMonth)}-${lastDay}` }
}

export function previousQuarter({ year, q }: Quarter): Quarter {
  return q === 1 ? { year: year - 1, q: 4 } : { year, q: (q - 1) as Quarter['q'] }
}

export function quarterLabel({ year, q }: Quarter): string {
  const names = ['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec']
  return `Q${q} ${year} (${names[q - 1]})`
}
