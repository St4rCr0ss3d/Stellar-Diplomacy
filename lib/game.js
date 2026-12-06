export const factions = [
  { name: 'Vesper Union', color: '#58dcc5' },
  { name: 'Helion Assembly', color: '#ffc073' },
  { name: 'Morrow Pact', color: '#c0a6ff' },
  { name: 'Astra League', color: '#ff859b' },
  { name: 'Kestrel Republic', color: '#9ed47e' },
  { name: 'Cygnus Combine', color: '#8bb6ff' },
]

export const startingSlots = metros => Math.min(factions.length, Math.floor((metros + 1) / 2))

export function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`)
  }
  return value
}

export function renameSeats(seats, names = []) {
  if (!Array.isArray(names) || names.length > seats.length) {
    throw new Error('Supply at most one faction name per seat.')
  }
  const namedSeats = seats.map((seat, index) => {
    const name = names[index] ?? ''
    if (typeof name !== 'string' || name.length > 36 || /[\p{Cc}\p{Cf}]/u.test(name)) {
      throw new Error('Faction names must be single lines of at most 36 characters.')
    }
    return name.trim() ? { ...seat, name: name.trim() } : seat
  })
  if (new Set(namedSeats.map(seat => seat.name.normalize('NFC').toLowerCase())).size !== seats.length) {
    throw new Error('Use a distinct name for each faction.')
  }
  return namedSeats
}

function sameOrder(options, order) {
  return options.find(option => Object.entries(option).every(([key, value]) => order[key] === value)
    && Object.keys(order).length === Object.keys(option).length)
}

export function lockOrders(raw, menu) {
  if (!Array.isArray(raw) || raw.length !== menu.length) throw new Error('Submit one order per unit.')
  const orders = {}
  for (const entry of raw) {
    const { id, ...choice } = entry ?? {}
    const unit = menu.find(unit => unit.id === id)
    const order = unit && sameOrder(unit.options, choice)
    if (!order || Object.hasOwn(orders, id)) throw new Error('Use each listed unit ID and copy one of its options exactly.')
    orders[id] = order
  }
  return orders
}

export function readNotes(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2400) {
    throw new Error('Include a private notes string of 1 to 2400 characters.')
  }
  return raw.trim()
}

export function readText(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 600) {
    throw new Error('Include a message of 1 to 600 characters.')
  }
  return raw.trim()
}
