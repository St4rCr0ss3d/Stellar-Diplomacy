import { createHash, randomBytes } from 'node:crypto'
import { compileCustomPlanet, loadCustomPlanets } from './custom-planets.js'
import { integer } from './game.js'

const worlds = ['Varda', 'Talos', 'Nacre', 'Iskra', 'Peregrine', 'Serein', 'Tharsis', 'Ianthe']
const places = ['Ashfield', 'Briar Vale', 'Cinder Reach', 'Dawn Coast', 'Ember Steppe', 'Frostmere',
  'Glass Basin', 'High March', 'Ironwood', 'Juniper Plain', 'Kingfisher Bay', 'Low Fen', 'Marble Heights', 'Red Bluff', 'Silver Flats']
const steps = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
const key = (q, r) => q + ',' + r
const distance = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r))

function gatewayPlans(count, pairs, shuffle) {
  const ring = shuffle(Array.from({ length: count }, (_, i) => i)).slice(0, pairs)
  const links = ring.map((world, i) => [world, ring[(i + 1) % ring.length]])
  const opposite = Math.floor(ring.length / 2)
  // Nonoverlapping chords raise each endpoint's degree from two to three.
  for (let i = 0; i < pairs - ring.length; i++) links.push([ring[i], ring[i + opposite]])
  return links
}

function buildPlanet({ id, name, radius, routes, metroCount }, roll, shuffle) {
  const map = new Map()
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      if (Math.abs(q + r) <= radius) map.set(key(q, r), { q, r })
    }
  }
  const hexes = shuffle(map.values())
  const adjacent = ({ q, r }) => steps.map(([dq, dr]) => map.get(key(q + dq, r + dr))).filter(Boolean)
  const reserved = new Set()
  const groups = []
  const seedRegion = cells => {
    const group = { id: id + '-' + (groups.length + 1), cells, terrain: 'land', neighbors: new Set() }
    for (const cell of cells) {
      cell.region = group.id
      reserved.add(cell)
    }
    groups.push(group)
    return group
  }

  // Alternate corners give the gateway regions room to stay separate.
  const corner = roll(6)
  const endpointCorners = shuffle([0, 2, 4].map(offset => steps[(corner + offset) % 6]))
  const endpoints = routes.map((route, i) => {
    const [q, r] = endpointCorners[i]
    const site = map.get(key(q * radius, r * radius))
    const extra = shuffle(adjacent(site)).find(cell => !reserved.has(cell))
    site.resource = 'gateway'
    return { route, site, group: seedRegion([site, extra]) }
  })

  const metros = []
  for (let i = 0; i < metroCount; i++) {
    const free = hexes.filter(cell => !reserved.has(cell))
    const spread = cell => metros.length ? Math.min(...metros.map(entry => distance(entry.site, cell))) : 0
    const site = free.reduce((best, cell) => spread(cell) > spread(best) ? cell : best)
    site.resource = 'metro'
    metros.push({ site, group: seedRegion([site]) })
  }

  for (const metro of metros.slice(0, 3)) {
    const open = hexes.filter(cell => !reserved.has(cell)).sort((a, b) => distance(a, metro.site) - distance(b, metro.site))
    const shared = open.find(cell => distance(cell, metro.site) === 1)
    const separate = open.find(cell => adjacent(cell).some(next => !reserved.has(next)))
    if (shared && (!separate || roll(3) === 0)) {
      shared.resource = 'starport'
      shared.region = metro.group.id
      metro.group.cells.push(shared)
      reserved.add(shared)
    } else {
      const site = separate ?? open[0]
      const extra = adjacent(site).find(next => !reserved.has(next))
      site.resource = 'starport'
      seedRegion(extra ? [site, extra] : [site])
    }
  }

  const target = radius === 2 ? 9 : 13
  while (groups.length < target) {
    const first = hexes.find(cell => !reserved.has(cell) && adjacent(cell).some(next => !reserved.has(next)))
    if (!first) break
    seedRegion([first, adjacent(first).find(cell => !reserved.has(cell))])
  }

  const groupById = new Map(groups.map(group => [group.id, group]))
  const frontier = hexes.filter(cell => cell.region && !endpoints.some(endpoint => endpoint.group.id === cell.region))
  for (const cell of frontier) {
    for (const next of adjacent(cell)) {
      if (next.region) continue
      next.region = cell.region
      groupById.get(cell.region).cells.push(next)
      frontier.push(next)
    }
  }
  for (const cell of hexes) {
    if (!cell.region) seedRegion([cell])
  }
  for (const group of groups) {
    for (const cell of group.cells) {
      for (const next of adjacent(cell)) {
        if (next.region !== group.id) group.neighbors.add(next.region)
      }
    }
    if (group.cells.length === 1 && group.cells[0].resource !== 'metro') {
      blockRegion(group, radius)
    }
  }
  return { id, name, radius, hexes, groups, endpoints }
}

function blockRegion(group, radius) {
  group.terrain = group.cells.some(cell => distance(cell, { q: 0, r: 0 }) === radius) ? 'ocean' : 'mountain'
  for (const cell of group.cells) delete cell.resource
}

function placeObstacles(planet, percent, shuffle) {
  const active = new Map(planet.groups.filter(group => group.terrain === 'land').map(group => [group.id, group]))
  let budget = Math.floor(planet.hexes.length * percent / 100)
    - planet.groups.filter(group => group.terrain !== 'land').reduce((sum, group) => sum + group.cells.length, 0)
  for (const group of shuffle(active.values())) {
    if (group.cells.length > budget || group.cells.some(cell => cell.resource)) continue
    const root = [...active.keys()].find(id => id !== group.id)
    const visited = new Set([root])
    for (const id of visited) {
      for (const neighbor of active.get(id).neighbors) {
        if (neighbor !== group.id && active.has(neighbor)) visited.add(neighbor)
      }
    }
    if (visited.size !== active.size - 1) continue
    active.delete(group.id)
    blockRegion(group, planet.radius)
    budget -= group.cells.length
  }
}

function pruneGateways(planets, routeCount, shuffle) {
  const routes = Array.from({ length: routeCount }, () => [])
  for (const planet of planets) {
    for (const endpoint of planet.endpoints) routes[endpoint.route].push({ planet: planet.id, ...endpoint })
  }
  const open = new Set(routes.filter(pair => pair.length === 2 && pair.every(endpoint => endpoint.site.resource === 'gateway')))
  for (const pair of shuffle(open)) {
    const touches = pair.some(endpoint => [...open].some(other => other !== pair && other.some(peer => (
      peer.planet === endpoint.planet && endpoint.group.neighbors.has(peer.group.id)
    ))))
    if (touches) open.delete(pair)
  }

  // Removing one endpoint removes the pair. Recheck its neighbors until no planet has just one.
  let changed
  do {
    const degrees = new Map()
    for (const pair of open) {
      for (const { planet } of pair) degrees.set(planet, (degrees.get(planet) ?? 0) + 1)
    }
    changed = false
    for (const pair of open) {
      if (!pair.some(({ planet }) => degrees.get(planet) === 1)) continue
      open.delete(pair)
      changed = true
    }
  } while (changed)

  for (const pair of routes) {
    if (!open.has(pair)) for (const { site } of pair) delete site.resource
  }
  return [...open].map(pair => pair.map(({ group }) => group.id))
}

export function generateCampaignBoard(seats, options = {}, imports) {
  const seed = options.seed ?? randomBytes(4).toString('hex')
  if (typeof seed !== 'string' || !seed.trim() || seed.length > 80) throw new Error('Seed must have 1 to 80 characters.')
  const custom = loadCustomPlanets(options.customPlanets, imports)
  const count = integer(options.planets ?? Math.max(seats.length, custom.length), 'Planets', Math.max(1, custom.length), worlds.length)
  const generated = count - custom.length
  const maxPairs = generated === 2 ? 2 : Math.min(generated * (generated - 1) / 2, Math.floor(3 * generated / 2))
  const pairs = integer(options.gateways ?? Math.min(maxPairs, 2), 'Generated gateway pairs', 0, maxPairs)
  if (pairs === 1) throw new Error('Choose zero or at least two gateway pairs so planets can have 0, 2, or 3 gateways.')
  const obstacles = integer(options.obstaclePercent ?? 20, 'Obstacle percentage', 0, 100)
  let randomState = createHash('sha256').update(seed).digest().readUInt32LE()
  const roll = length => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0
    return Math.floor(randomState / 4294967296 * length)
  }
  const shuffle = items => {
    const result = [...items]
    for (let i = result.length - 1; i > 0; i--) {
      const j = roll(i + 1)
      ;[result[i], result[j]] = [result[j], result[i]]
    }
    return result
  }
  const plans = gatewayPlans(generated, pairs, shuffle)
  const names = shuffle(worlds)
  const authored = custom.map((data, index) => compileCustomPlanet(data, 'P' + (index + 1)))
  const authoredStarts = authored.reduce((total, { planet }) => total + planet.maxStartingFactions, 0)
  const minimumStarts = seats.length >= 5 && generated ? Math.max(1, Math.ceil((seats.length - authoredStarts) / generated)) : 1
  const shapes = Array.from({ length: generated }, (_, index) => {
    const routes = plans.flatMap((pair, route) => pair.includes(index) ? [route] : [])
    const radius = count === 1 || routes.length || minimumStarts >= 4 ? 3 : 2 + roll(2)
    const metroCount = count === 1 && seats.length >= 4 ? 2 * seats.length - 1
      : Math.max(2 * minimumStarts - 1, radius === 2 ? 3 + roll(2) : 5 + roll(3))
    return buildPlanet({ id: 'P' + (custom.length + index + 1), name: names[index], radius, routes, metroCount }, roll, shuffle)
  })
  const gateways = pruneGateways(shapes, plans.length, shuffle)

  const planets = []
  const regions = {}
  const ground = {}
  const owners = {}
  for (const map of authored) {
    for (const hex of map.planet.hexes) if (hex.gatewayPair !== undefined) hex.gatewayPair += gateways.length
    planets.push(map.planet)
    Object.assign(regions, map.regions)
    Object.assign(ground, map.ground)
    Object.assign(owners, Object.fromEntries(map.planet.surface.map(id => [id, null])))
    gateways.push(...map.gateways)
  }
  for (const planet of shapes) {
    const sites = planet.groups.filter(group => group.terrain === 'land' && group.cells.every(cell => !cell.resource))
    for (const [structure, odds] of [['weaponDepot', 3], ['stronghold', 2]]) {
      if (!sites.length) break
      const lottery = createHash('sha256').update(JSON.stringify([seed, planet.id, structure])).digest()
      if (lottery[0] / 256 >= 1 / odds) continue
      const [site] = sites.splice(lottery.readUInt32LE(1) % sites.length, 1)
      site.cells[0].resource = structure
    }
    placeObstacles(planet, obstacles, shuffle)
    const names = shuffle(places)
    const surface = []
    for (const [i, group] of planet.groups.entries()) {
      const { id, terrain, cells } = group
      const anchor = cells.find(cell => cell.resource === 'metro') ?? cells[0]
      const region = { id, planet: planet.id, name: names[i] ?? planet.name + ' ' + (i + 1), terrain, anchor: { q: anchor.q, r: anchor.r } }
      regions[id] = region
      if (terrain !== 'land') continue
      surface.push(id)
      ground[id] = [...group.neighbors].filter(to => planet.groups.find(neighbor => neighbor.id === to).terrain === 'land')
      owners[id] = null
      if (cells.some(cell => cell.resource === 'starport')) region.starport = true
      if (cells.some(cell => cell.resource === 'metro')) region.metro = true
      if (cells.some(cell => cell.resource === 'weaponDepot')) region.weaponDepot = true
      if (cells.some(cell => cell.resource === 'stronghold')) region.stronghold = true
    }
    planets.push({ id: planet.id, name: planet.name, surface, hexes: planet.hexes })
  }
  for (const [from, to] of gateways) {
    if (!ground[from].includes(to)) ground[from].push(to)
    if (!ground[to].includes(from)) ground[to].push(from)
  }
  return { board: { seed, planets, regions, ground, gateways }, owners }
}
