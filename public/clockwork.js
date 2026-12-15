function pairIndex(board, hand) {
  return board.gateways.findIndex(([from, to]) => from === hand.hub && hand.cycle.includes(to))
}

export function clockNote(board, hand) {
  const index = pairIndex(board, hand)
  const start = hand.cycle.indexOf(board.gateways[index][1])
  const route = hand.cycle.map((_, i) => board.regions[hand.cycle[(start + i) % hand.cycle.length]].name)
  return `G${index + 1} connects ${board.regions[hand.hub].name} to ${route[0]} now. Each ${hand.interval} it advances to ${route.slice(1).join(' → ')}, then repeats.`
}

// Derive the live board or a replay frame without changing earlier positions.
export function clockBoard(board, year, turn) {
  let result = board
  for (const planet of board.planets) {
    for (const hand of planet.effects ?? []) {
      if (hand.type !== 'clockHand') continue
      const { hub, cycle, interval, adjacent } = hand
      const index = pairIndex(board, hand)
      const old = board.gateways[index][1]
      const tick = Math.max(1, (interval === 'turn' ? turn : year) || 1) - 1
      const next = cycle[tick % cycle.length]
      if (old === next) continue
      if (result === board) result = { ...board, gateways: [...board.gateways], ground: { ...board.ground },
        regions: { ...board.regions }, planets: [...board.planets] }
      const { ground, regions, planets } = result
      result.gateways[index] = [hub, next]
      if (!adjacent.includes(old)) {
        ground[hub] = ground[hub].filter(id => id !== old)
        ground[old] = ground[old].filter(id => id !== hub)
      }
      if (!adjacent.includes(next)) {
        ground[hub] = [...ground[hub], next]
        ground[next] = [...ground[next], hub]
      }
      regions[old] = { ...regions[old], gateway: false }
      regions[next] = { ...regions[next], gateway: true }
      const slot = board.planets.indexOf(planet)
      const hexes = [...planets[slot].hexes]
      const previous = hand.sites[cycle.indexOf(old)]
      const target = hand.sites[cycle.indexOf(next)]
      const { resource, gatewayPair, ...empty } = hexes[previous]
      hexes[previous] = empty
      hexes[target] = { ...hexes[target], resource, gatewayPair }
      planets[slot] = { ...planet, hexes }
    }
  }
  return result
}
