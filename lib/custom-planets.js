import { readdirSync, readFileSync } from 'node:fs'
import { integer, startingSlots } from './game.js'

const directory = new URL('../Planet%20Maker/Custom%20Planets/', import.meta.url)
const filenamePattern = /^([a-z0-9]+(?:-[a-z0-9]+)*)-map\.json$/
const steps = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
const key = ({ bodyId, q, r }) => JSON.stringify([bodyId, q, r])
const paletteSlots = ['planetClear', 'planetObstruct', 'moonClear', 'moonObstruct', 'extra1', 'extra2']
const isHexColor = color => typeof color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)
const structureTypes = [
  { list: 'weaponsDepots', type: 'weaponDepot', label: 'Weapons Depot' },
  { list: 'strongholds', type: 'stronghold', label: 'Stronghold' },
]
const structures = new Map(structureTypes.map(structure => [structure.label.toLowerCase(), structure]))
const noOrbitalOperations = 'No Orbital Operations'
const markerLabel = marker => typeof marker?.label === 'string' ? marker.label.trim().toLowerCase() : ''
const clockHands = new Map([
  ['minute hand', ['City of Twelve', 'City of Three', 'City of Six', 'City of Nine']],
  ['hour hand', ['Brass Cathedral', 'Right Escapement', 'Meridian Station', 'Left Escapement']],
])
const ruleTypes = new Map([
  ['spice blow/ sandworm threat', 'spice'],
  ['ocean ford', 'ford'],
  ['flooding', 'tidalBasin'],
  ['the sovereign spire', 'throne'],
  ['automated defense hub', 'nativeHub'],
  ['hallucenogic spores', 'spores'],
  ['hallucinogenic spores', 'spores'],
  ['permanent darkness', 'darkness'],
  [noOrbitalOperations.toLowerCase(), 'noOrbitalOperations'],
  ['underworld', 'noOrbitalOperations'],
  ['flagship eternity', 'flagshipSalvage'],
])

function files() {
  try {
    return new Map(readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const id = entry.isFile() && filenamePattern.exec(entry.name)?.[1]
      return id ? [[id, entry.name]] : []
    }))
  } catch (error) {
    if (error.code === 'ENOENT') return new Map()
    throw error
  }
}

function readMap(filename) {
  return JSON.parse(readFileSync(new URL(filename, directory), 'utf8').replace(/^\uFEFF/, ''))
}

export function listCustomPlanets() {
  return [...files()].map(([id, filename]) => {
    try {
      const { planet: { name, biome, maxStartingFactions } } = compileCustomPlanet({ id, source: readMap(filename) }, 'P1')
      return { id, name, biome, maxStartingFactions }
    } catch {
      return { id, name: id, invalid: true }
    }
  })
}

export function loadCustomPlanets(ids = [], imports = new Map()) {
  if (!Array.isArray(ids) || ids.length > 8 || new Set(ids).size !== ids.length) {
    throw new Error('Choose up to eight distinct custom planets.')
  }
  if (!ids.length) return []
  const catalog = files()
  return ids.map(id => {
    if (imports.has(id)) return { id, source: imports.get(id) }
    const filename = catalog.get(id)
    if (!filename && typeof id === 'string' && /^import-[a-f\d]{64}$/.test(id)) {
      throw new Error('An imported map is no longer loaded. Import its JSON again.')
    }
    if (!filename) throw new Error('Choose a custom planet from the map catalog.')
    try {
      return { id, source: readMap(filename) }
    } catch {
      throw new Error('Could not read the ' + id + ' map as JSON.')
    }
  })
}

export function preparePlanetImport(source, id) {
  if (typeof source?.name !== 'string' || !source.name.trim()) throw new Error('Give the planet a name in Planet Maker before exporting.')
  const special = source.markers?.special
  if (special !== undefined && (!Array.isArray(special) || special.some(marker => {
    const label = markerLabel(marker)
    return !structures.has(label) && !['noOrbitalOperations', 'flagshipSalvage'].includes(ruleTypes.get(label))
  }))) {
    throw new Error('Skirmish imports support Weapons Depot, Stronghold, No Orbital Operations and Flagship Eternity markers. Remove other special markers and export again.')
  }
  if ((source.description != null && typeof source.description !== 'string') || (source.biome != null && typeof source.biome !== 'string')) {
    throw new Error('The planet description and biome must be text.')
  }
  const map = { ...source, name: source.name.trim() }
  const { planet, regions } = compileCustomPlanet({ id, source: map }, 'P1')
  if ([...planet.bodies, ...Object.values(regions)].some(place => typeof place.name !== 'string' || !place.name.trim())) {
    throw new Error('Give each body and region a name in Planet Maker before exporting.')
  }
  return { source: map, entry: { id, name: planet.name, biome: planet.biome, maxStartingFactions: planet.maxStartingFactions, imported: true } }
}

export function compileCustomPlanet({ id: customId, source }, id) {
  const { name, biome, description, bodies, markers, regions: authored } = source
  const label = name || customId
  const valid = (condition, message) => {
    if (!condition) throw new Error(label + ': ' + message)
  }
  valid(name && Array.isArray(bodies) && bodies.length && bodies.length <= 3
    && Array.isArray(authored) && markers, 'Missing planet name, bodies, regions or markers.')
  const bodyById = new Map(bodies.map(body => [body.id, body]))
  valid(bodyById.size === bodies.length && bodies.every(body => typeof body.id === 'string' && body.name
    && Number.isInteger(body.radius) && body.radius >= 0 && body.radius <= 8), 'Invalid body definition.')
  const hexPalette = Object.fromEntries(paletteSlots.filter(slot => isHexColor(source.hexPalette?.[slot]))
    .map(slot => [slot, source.hexPalette[slot]]))
  const regionByCell = new Map()
  const cellByKey = new Map()
  const regionIds = new Set()
  const hexes = []
  const regions = Object.fromEntries(authored.map((region, index) => {
    const body = bodyById.get(region.bodyId)
    valid(region.id && !regionIds.has(region.id) && region.name && body?.radius && Array.isArray(region.hexes)
      && region.hexes.length, 'Each region must have a unique ID and playable-body hexes.')
    regionIds.add(region.id)
    const regionId = id + '-' + (index + 1)
    const terrain = region.impassable ? (biome === 'Oceanic' || /ocean/i.test(region.name) ? 'ocean' : 'mountain') : 'land'
    const entry = { id: regionId, planet: id, bodyId: body.id, name: region.name, terrain, anchor: region.hexes[0] }
    for (const { q, r } of region.hexes) {
      const cell = { q, r, bodyId: body.id, region: regionId }
      const at = key(cell)
      valid(Number.isInteger(q) && Number.isInteger(r) && Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= body.radius
        && !cellByKey.has(at), 'Overlapping or out-of-bounds hexes in ' + region.name + '.')
      const paint = source.hexColors?.[body.id + ':' + q + ',' + r]
      const color = paint === 'extra1' || paint === 'extra2' ? hexPalette[paint] : paint
      if (isHexColor(color)) cell.color = color
      cellByKey.set(at, cell)
      regionByCell.set(at, entry)
      hexes.push(cell)
    }
    return [regionId, entry]
  }))
  valid(hexes.length === bodies.reduce((sum, body) => sum + (body.radius ? 1 + 3 * body.radius * (body.radius + 1) : 0), 0),
    'Assign every playable hex to a region before exporting.')

  function mark(marker, type) {
    const at = key(marker)
    const cell = cellByKey.get(at)
    const region = regionByCell.get(at)
    valid(cell && !cell.resource && region.terrain === 'land', 'Each ' + type + ' needs its own playable hex.')
    valid(type !== 'metro' || !region.metro, 'Each metropolis needs its own region.')
    cell.resource = type
    region[type] = true
    if (type === 'starport') region.starportCount = (region.starportCount ?? 0) + 1
    if (type === 'metro') region.anchor = { q: cell.q, r: cell.r }
    return region.id
  }
  for (const marker of markers.metropolises ?? []) mark(marker, 'metro')
  for (const marker of markers.starports ?? []) mark(marker, 'starport')
  const gateways = (markers.gateways ?? []).map(({ from, to }, index) => {
    const pair = [mark(from, 'gateway'), mark(to, 'gateway')]
    valid(pair[0] !== pair[1], 'A gateway pair must link two different regions.')
    for (const endpoint of [from, to]) cellByKey.get(key(endpoint)).gatewayPair = index
    return pair
  })
  function markStructure(marker, { type, label }) {
    valid(marker && typeof marker === 'object', 'Invalid ' + label + ' marker.')
    const at = key(marker)
    const region = regionByCell.get(at)
    valid(region && region.terrain === 'land' && !cellByKey.get(at).resource, 'Each ' + label + ' needs its own playable hex.')
    valid(!region[type], 'Each ' + label + ' needs its own playable region.')
    mark(marker, type)
  }
  for (const structure of structureTypes) {
    const entries = markers[structure.list]
    if (entries === undefined) continue
    valid(Array.isArray(entries), structure.label + ' markers must be a list.')
    for (const marker of entries) markStructure(marker, structure)
  }
  const effects = []
  for (const marker of markers.special ?? []) {
    const label = markerLabel(marker)
    const structure = structures.get(label)
    if (structure) {
      markStructure(marker, structure)
      continue
    }
    const region = regionByCell.get(key(marker))
    if (clockHands.has(label)) {
      const cycle = clockHands.get(label).map(name => Object.values(regions).find(site => site.name === name && site.terrain === 'land')?.id)
      valid(region && cycle.every(Boolean) && gateways.some(([from, to]) => from === region.id && to === cycle[0])
        && !effects.some(effect => effect.label === marker.label), 'Check the start gateway and destinations for ' + marker.label + '.')
      effects.push({ type: 'clockHand', label: marker.label, hub: region.id, cycle,
        interval: label === 'minute hand' ? 'turn' : 'year' })
      continue
    }
    const type = ruleTypes.get(label) ?? 'note'
    if (type === 'darkness') {
      valid(region && !effects.some(effect => effect.type === type), 'Use a single Permanent Darkness marker on the map.')
      effects.push({ type, label: marker.label, note: marker.note })
      continue
    }
    if (type === 'noOrbitalOperations') {
      valid(region, 'Place the No Orbital Operations marker on a hex assigned to a region on the affected body.')
      const { bodyId } = region
      const { name: bodyName } = bodyById.get(bodyId)
      valid(!effects.some(effect => effect.type === type && effect.bodyId === bodyId),
        'Use at most one No Orbital Operations marker per body.')
      effects.push({ type, bodyId, label: marker.label.trim(),
        note: `Starships and flagships cannot land on ${bodyName}, support armies on it, or support attacks into it. Other bodies follow their own rules.` })
      continue
    }
    valid(region && !region.special, 'Each special marker must identify a region of its own.')
    valid(type !== 'throne' || region.metro, 'The Sovereign Spire must be a metropolis.')
    valid(type !== 'spice' || (region.terrain === 'land' && !region.metro && !region.gateway),
      'Spice deserts must be open and contain no metropolis or gateway.')
    valid((type !== 'ford' && type !== 'tidalBasin') || (!region.metro && !region.starport && !region.gateway && !region.weaponDepot && !region.stronghold),
      'Tidal regions must have no permanent resources or gateway.')
    valid(type !== 'nativeHub' || region.terrain === 'land', 'Automated Defense Hubs must be on playable land.')
    valid(type !== 'spores' || region.terrain === 'land', 'Hallucinogenic Spores must be on playable land.')
    valid(type !== 'flagshipSalvage' || region.terrain === 'land', 'Flagship Eternity wrecks must be on playable land.')
    region.special = { type, label: marker.label, note: marker.note, q: marker.q, r: marker.r }
  }
  const wrecks = Object.values(regions).filter(region => region.special?.type === 'flagshipSalvage')
  if (wrecks.length) {
    valid(wrecks.length === 2, 'Flagship Eternity requires exactly two wreck regions.')
    effects.push({ type: 'flagshipSalvage', label: 'Flagship Eternity', sites: wrecks.map(region => region.id),
      note: `Control both ${wrecks[0].name} and ${wrecks[1].name} at year-end to receive a free flagship for the following year. It can deploy to any open world and costs no regular starships.` })
  }
  const tidalBasins = Object.values(regions).filter(region => region.special?.type === 'tidalBasin')
  valid(tidalBasins.every(region => region.terrain === tidalBasins[0].terrain),
    'Flooding regions must all start in the same state.')
  const hubs = Object.values(regions).filter(region => region.special?.type === 'nativeHub').map(region => region.id)
  const metros = Object.values(regions).filter(region => region.metro && region.special?.type !== 'throne'
    && region.special?.type !== 'nativeHub').length
  // Older authored maps could set any cap through four as long as each faction got a metropolis.
  const capacity = Math.min(metros, Math.max(4, startingSlots(metros)))
  const maxStartingFactions = integer(source.maxStartingFactions ?? capacity, label + ' starting factions', 1, capacity)
  const surface = Object.values(regions).filter(region => region.terrain === 'land'
    || region.special?.type === 'ford' || region.special?.type === 'tidalBasin')
    .map(region => region.id)
  const neighbors = new Map(surface.map(at => [at, new Set()]))
  for (const { bodyId, q, r, region } of hexes) {
    if (!neighbors.has(region)) continue
    for (const [dq, dr] of steps) {
      const adjacent = cellByKey.get(key({ bodyId, q: q + dq, r: r + dr }))?.region
      if (adjacent !== region && neighbors.has(adjacent)) neighbors.get(region).add(adjacent)
    }
  }
  const ground = Object.fromEntries([...neighbors].map(([at, links]) => [at, [...links]]))
  for (const hand of effects.filter(effect => effect.type === 'clockHand')) {
    hand.adjacent = hand.cycle.filter(at => ground[hand.hub].includes(at))
    hand.sites = hand.cycle.map((at, i) => hexes.findIndex(hex =>
      hex.region === at && (i === 0 ? hex.resource === 'gateway' : !hex.resource)))
    valid(hand.sites.every(index => index >= 0), 'Each clock destination needs a dedicated gateway hex.')
  }
  const natives = hubs.length ? { id: id + '-N', name: name + ' Defense Droids', color: '#cce879', hubs } : undefined
  return {
    planet: { id, name, customId, biome, description, maxStartingFactions, bodies, surface, hexes,
      ...(Object.keys(hexPalette).length ? { hexPalette } : {}),
      ...(effects.length ? { effects } : {}),
      ...(natives ? { natives } : {}) }, regions, ground, gateways,
  }
}
