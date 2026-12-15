import test from 'node:test'
import assert from 'node:assert/strict'
import { createCampaign, playCampaign } from '../lib/campaign.js'
import { campaignDemo } from '../lib/campaign-players.js'
import { compileCustomPlanet, loadCustomPlanets, preparePlanetImport } from '../lib/custom-planets.js'
import { createSeats } from '../lib/players.js'
import { terrainColors } from '../public/terrain.js'
import { clockBoard } from '../public/clockwork.js'

const seats = createSeats(['Alpha', 'Beta', 'Gamma', 'Delta'])
const customPlanets = ['aquarius', 'arrakis', 'phobos', 'piety']
const hold = view => ({ orders: view.menu.map(({ id }) => ({ id, action: 'hold' })) })
const army = (id, owner, at) => ({ id, owner, at, type: 'army' })
const sites = (board, planet, type) => planet.surface.filter(at => board.regions[at].special?.type === type)

test('Chronaxis rotates both routes for orders and restores the authored hexes in replay', async () => {
  const match = createCampaign(seats.slice(0, 2), {
    planets: 2, customPlanets: ['phobos', 'chronaxis'], maxYears: 5, diplomacy: false,
  })
  const original = match.board
  const planet = original.planets[1]
  const [minute, hour] = planet.effects
  const hub = minute.hub
  match.openingComplete = true
  match.owners[hub] = 'F1'
  match.owners[minute.cycle[2]] = 'F2'
  match.armies = [army('F1-A1', 'F1', hub), army('F2-A1', 'F2', minute.cycle[2])]
  const observations = []
  await playCampaign(match, (seat, view) => {
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    if (seat.id === 'F1' && view.planet.id === planet.id) observations.push({ view, board: match.board })
    return hold(view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1).message)
  assert.equal(observations.length, 20)
  for (const { view, board } of observations) {
    const names = [['City of Twelve', 'City of Three', 'City of Six', 'City of Nine'][view.turn - 1],
      ['Brass Cathedral', 'Right Escapement', 'Meridian Station', 'Left Escapement'][(view.year - 1) % 4]]
    const links = view.regions.find(region => region.id === hub).links
    assert.deepEqual(links.map(id => board.regions[id].name).sort(), [...names].sort())
    assert.deepEqual(view.menu.find(entry => entry.at === hub).options.filter(o => o.action === 'move').map(o => o.to).sort(), [...links].sort())
    for (const at of [...minute.cycle, ...hour.cycle]) assert.equal(board.ground[at].includes(hub), links.includes(at))
    for (const name of names) assert.ok(view.planet.rules.some(rule => rule.includes(name + ' now')))
    const replay = clockBoard(match.board, view.year, view.turn)
    assert.deepEqual(replay.gateways, board.gateways)
    assert.deepEqual(replay.planets[1].hexes, board.planets[1].hexes)
    assert.deepEqual(board.gateways[0], original.gateways[0])
  }
  assert.deepEqual(observations[16].board.planets[1].hexes, planet.hexes)
})

test('a standard Planet Maker import can be played beside a catalog map', async () => {
  const [{ source }] = loadCustomPlanets(['pendulum'])
  const id = 'import-' + 'a'.repeat(64)
  const { source: imported, entry } = preparePlanetImport({ ...source, name: 'Trial World' }, id)
  assert.deepEqual(entry, { id, name: 'Trial World', biome: source.biome, maxStartingFactions: 3, imported: true })
  const imports = new Map([[id, imported]])
  const options = { gameType: 'solar', planets: 2, customPlanets: ['phobos', id], maxYears: 1, diplomacy: false }
  const match = createCampaign(seats.slice(0, 3), options, imports)
  const [, planet] = match.board.planets
  assert.equal(planet.name, 'Trial World')
  assert.equal(planet.description, source.description)
  assert.deepEqual(planet.hexPalette, source.hexPalette)
  assert.equal(match.board.gateways.length, 4)
  assert.ok(planet.hexes.filter(hex => hex.resource === 'gateway').every(hex => hex.gatewayPair > 0))
  imports.clear()
  assert.throws(() => createCampaign(seats.slice(0, 3), options, imports), /Import its JSON again/)
  await playCampaign(match, (seat, view) => view.stage === 'orders' ? hold(view) : campaignDemo(seat, view))
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.equal(match.events.filter(event => event.type === 'openingClaim' && event.planet === planet.id).length, 3)
})

test('skirmish uploads explain unsupported special rules and invalid map geometry', () => {
  const [standard, special] = loadCustomPlanets(['pendulum', 'piety'])
  assert.throws(() => preparePlanetImport(special.source, 'import-test'), /Remove other special markers/)
  const broken = structuredClone(standard.source)
  broken.regions.pop()
  assert.throws(() => preparePlanetImport(broken, 'import-test'), /Assign every playable hex/)
})

test('Planet Maker imports recognize weapons depots and strongholds as standard structures', () => {
  const [{ source }] = loadCustomPlanets(['pendulum'])
  const { planet } = compileCustomPlanet({ id: 'pendulum', source }, 'P1')
  const [depot, stronghold] = [...new Map(planet.hexes.filter(hex => !hex.resource && planet.surface.includes(hex.region))
    .map(hex => [hex.region, hex])).values()]
  const markers = [depot, stronghold].map(({ bodyId, q, r }, i) => ({ bodyId, q, r, label: i ? 'Stronghold' : 'Weapons Depot' }))
  const id = 'import-structures'
  const imported = preparePlanetImport({ ...source, markers: { ...source.markers, special: markers } }, id)
  const { regions, planet: world } = compileCustomPlanet({ id, source: imported.source }, 'P1')
  assert.equal(regions[depot.region].weaponDepot, true)
  assert.equal(regions[stronghold.region].stronghold, true)
  assert.ok(world.hexes.some(hex => hex.region === depot.region && hex.resource === 'weaponDepot'))
  assert.ok(world.hexes.some(hex => hex.region === stronghold.region && hex.resource === 'stronghold'))

  const [weaponsDepot, fort] = markers.map(({ bodyId, q, r }) => ({ bodyId, q, r }))
  const v3 = { ...source, markers: { ...source.markers, weaponsDepots: [weaponsDepot], strongholds: [fort] } }
  const v3Import = preparePlanetImport(v3, id)
  assert.deepEqual(compileCustomPlanet({ id, source: v3Import.source }, 'P1'), compileCustomPlanet({ id, source: imported.source }, 'P1'))
  assert.throws(() => preparePlanetImport({ ...v3, markers: { ...v3.markers, strongholds: [weaponsDepot] } }, id),
    /Stronghold needs its own playable hex/)
})

test('No Orbital Operations blocks only the marked body, even for flagships and gateway attacks', async () => {
  const [{ source }] = loadCustomPlanets(['pendulum'])
  const [first, restricted, last] = source.bodies
  const region = source.regions.find(entry => entry.bodyId === restricted.id)
  const marker = { ...region.hexes[0], bodyId: restricted.id, label: 'No Orbital Operations' }
  const authored = { ...source, name: 'Pelagia', bodies: [{ ...restricted, name: 'Pelagia' }, first, last],
    markers: { ...source.markers, special: [marker] } }
  const id = 'import-pelagia'
  const { source: imported } = preparePlanetImport(authored, id)
  assert.throws(() => preparePlanetImport({ ...authored, markers: { ...authored.markers, special: [marker, marker] } }, id),
    /one No Orbital Operations marker per body/)
  const match = createCampaign(seats.slice(0, 2), { gameType: 'solar', planets: 2, customPlanets: [id, 'pendulum'],
    maxYears: 2, diplomacy: false }, new Map([[id, imported]]))
  const { board } = match
  const [pelagia, other] = board.planets
  const find = (planet, name) => planet.surface.find(at => board.regions[at].name === name)
  const closedPort = find(pelagia, 'Slingshot')
  const moonPort = find(pelagia, 'Inflection')
  const otherPort = find(other, 'Slingshot')
  const attacker = army('F1-A1', 'F1', find(pelagia, 'Jump Point B'))
  const defender = army('F2-A1', 'F2', find(pelagia, 'Jump Point A'))
  match.openingComplete = true
  match.armies = [attacker, defender]
  Object.assign(match.owners, { [find(pelagia, 'North Ridge')]: 'F1', [find(pelagia, 'Safe Haven')]: 'F2',
    [closedPort]: 'F1', [find(other, 'Inflection')]: 'F1' })

  board.regions[find(pelagia, 'Safe Haven')].starport = true
  let rejectedLanding = false
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'sanction' && seat.id === 'F2') return { sanction: null, trade: 'F1' }
    if (view.stage === 'sanction' && seat.id === 'F1') return { sanction: null, flagship: true }
    if (view.stage === 'deployment') {
      if (view.year === 1) return { deployments: {} }
      assert.match(view.planets[0].rules.join(' '), /cannot land on Pelagia/)
      assert.ok(view.planets[0].neutralLandingSites.some(({ id }) => id === moonPort))
      assert.ok(!view.planets[0].flagshipPorts?.some(({ id }) => id === closedPort))
      assert.ok(view.planets[1].neutralLandingSites.some(({ id }) => id === otherPort))
      const destination = seat.id === 'F1' ? pelagia.id : other.id
      return { deployments: Object.fromEntries(view.ships.map(ship => [ship, destination])) }
    }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    if (view.year === 2 && view.turn === 3 && view.planet.id === pelagia.id && seat.id === 'F1') {
      const walker = view.armies.find(unit => unit.at === moonPort)
      assert.ok(view.supportable.includes(walker.id))
      return { ...hold(view), missions: [{ id: view.availableShips[0], action: 'support', target: walker.id }] }
    }
    if (view.year !== 2 || view.turn !== 1) return hold(view)
    if (view.planet.id === other.id) return { ...hold(view), missions: [{ id: view.availableShips[0], action: 'land', target: otherPort }] }
    assert.match(view.planet.rules.join(' '), /support attacks into it/)
    assert.equal(view.regions.find(({ id }) => id === closedPort).orbitalBlocked, true)
    assert.equal(view.regions.find(({ id }) => id === moonPort).orbitalBlocked, undefined)
    if (seat.id !== 'F1') return hold(view)
    const [flagship] = view.flagships
    const regular = view.availableShips.find(id => id !== flagship)
    assert.ok(view.supportable.includes(attacker.id))
    assert.ok(!view.supportable.includes(defender.id))
    for (const landingSites of [view.landingSites, view.flagshipLandingSites]) {
      assert.ok(landingSites.includes(moonPort))
      assert.ok(!landingSites.includes(closedPort))
    }
    if (!error) return { ...hold(view), missions: [{ id: flagship, action: 'land', target: closedPort }] }
    assert.match(error, /vacant site/)
    rejectedLanding = true
    const orders = hold(view).orders.map(order => order.id === attacker.id ? { ...order, action: 'move', to: defender.at } : order)
    return { orders, missions: [{ id: regular, action: 'support', target: attacker.id }, { id: flagship, action: 'land', target: moonPort }] }
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(rejectedLanding)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const firstTransit = event => event.year === 2 && event.turn === 1
  const { outcomes, blockedOrbitalSupport } = match.events.find(event => firstTransit(event) && event.type === 'moves')
  assert.deepEqual(blockedOrbitalSupport, [{ unit: attacker.id, at: defender.at }])
  assert.equal(outcomes.find(({ unit }) => unit.id === attacker.id).result, 'blocked')
  const { landings, ships } = match.events.find(event => firstTransit(event) && event.type === 'missions')
  assert.deepEqual(landings.map(({ unit }) => [unit.at, !!unit.elite]).sort(), [[moonPort, true], [otherPort, false]].sort())
  assert.ok(!ships.some(ship => ship.target === attacker.id))
  const moonWalker = landings.find(({ unit }) => unit.at === moonPort).unit
  const later = match.events.find(event => event.type === 'missions' && event.year === 2 && event.turn === 3)
  assert.ok(later.ships.some(ship => ship.mission === 'support' && ship.target === moonWalker.id))
})

test('Graveyard of Kings awards a free flagship that can deploy to another world', async () => {
  const id = 'graveyard-of-kings'
  const [{ source }] = loadCustomPlanets([id])
  assert.doesNotThrow(() => preparePlanetImport(source, 'import-graveyard'))
  const match = createCampaign(seats.slice(0, 2), { gameType: 'solar', planets: 2, customPlanets: [id],
    seed: 'eternity', maxYears: 3, diplomacy: false })
  const [graveyard, front] = match.board.planets
  const { regions, ground } = match.board
  const [{ sites: [bow, stern] }] = graveyard.effects
  assert.deepEqual([regions[bow].name, regions[stern].name], ['Eternity Bow', 'Eternity Stern'])
  const approach = ground[stern].find(at => at !== bow)
  const cities = graveyard.surface.filter(at => regions[at].metro && !regions[at].starport && at !== approach)
  match.openingComplete = true
  match.armies = [army('F2-A1', 'F2', approach)]
  match.owners[front.surface.find(at => regions[at].starport && !regions[at].metro)] = 'F1'
  Object.assign(match.owners, { [bow]: 'F1', [stern]: 'F1', [cities[0]]: 'F1', [cities[1]]: 'F2' })

  await playCampaign(match, (seat, view) => {
    if (view.stage === 'sanction' && view.year === 2 && seat.id === 'F2') {
      return { sanction: { target: 'F1', planet: front.id } }
    }
    if (view.stage === 'deployment') {
      if (view.year === 2 && seat.id === 'F1') {
        assert.deepEqual(view.planets[0].wrecks.map(({ owner }) => owner), ['F1', 'F1'])
        assert.equal(view.ships.length, 2)
        assert.ok(view.flagshipPlanets.includes(front.id))
        assert.ok(!view.eligiblePlanets.includes(front.id))
        return { deployments: { [view.flagships[0]]: front.id } }
      }
      if (view.year === 3 && seat.id === 'F1') assert.equal(view.flagships, undefined)
      return { deployments: {} }
    }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    if (view.year === 2 && view.turn === 4 && seat.id === 'F2' && view.planet.id === graveyard.id) {
      return { orders: [{ id: 'F2-A1', action: 'move', to: stern }] }
    }
    return hold(view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.deepEqual(match.events.filter(event => event.type === 'flagshipSalvage').map(({ forYear, awards }) => [forYear, awards]),
    [[2, [{ planet: graveyard.id, owner: 'F1' }]]])
  const fleets = match.events.filter(event => event.type === 'deployments')
  assert.ok(fleets[1].ships.some(ship => ship.flagship && ship.salvage && ship.owner === 'F1' && ship.planet === front.id))
  assert.ok(fleets[2].ships.every(ship => !ship.salvage))
  assert.equal(match.owners[stern], 'F2')
  assert.ok(!match.events.some(event => event.type === 'fallback'))
})

test('Umbria hides enemy ground activity across the planet while resolving blind orders', async () => {
  const match = createCampaign(seats.slice(0, 2), { planets: 1, customPlanets: ['umbria'], maxYears: 1, diplomacy: false })
  const { board } = match
  const [umbria] = board.planets
  const find = name => umbria.surface.find(at => board.regions[at].name === name)
  const port = find('Decayed Forest')
  const attacker = army('F1-A1', 'F1', find('Ashen Meadow'))
  const defender = army('F2-A1', 'F2', port)
  assert.deepEqual(umbria.effects.map(effect => effect.type), ['darkness'])
  assert.equal(umbria.maxStartingFactions, 2)
  assert.ok(umbria.surface.every(at => board.regions[at].special?.type !== 'darkness'))
  match.openingComplete = true
  match.owners[find('Aurora Gleams')] = 'F1'
  match.owners[find('Dusk Town')] = 'F2'
  match.armies = [attacker, defender]

  const reports = []
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') {
      assert.ok(view.planets[0].neutralLandingSites.some(site => site.id === port))
      assert.match(view.planets[0].rules.join(' '), /entire planet/)
      return { deployments: { [view.ships[0]]: umbria.id } }
    }
    if (view.planet) {
      assert.match(view.planet.rules.join(' '), /Permanent Darkness/)
      assert.ok(view.armies.every(unit => unit.owner === seat.id))
      assert.ok(view.ships.filter(ship => ship.owner !== seat.id).every(ship => !Object.hasOwn(ship, 'target')))
      const { alerts, combatStrength } = view.planetNotebook.intelReport
      assert.deepEqual(Object.keys(combatStrength), ['ownArmies', 'ownStarships', 'own'])
      assert.ok(!alerts?.some(alert => alert.includes('combat strength')))
    }
    if (view.stage === 'orders' && seat.id === 'F1') {
      assert.ok(view.menu.every(entry => entry.options.every(option => option.unit !== defender.id)))
      if (view.season === 'Transit') {
        assert.deepEqual(view.supportable, [attacker.id])
        assert.ok(view.landingSites.includes(port))
        assert.ok(view.menu[0].options.some(option => option.action === 'move' && option.to === port))
        return { orders: view.turn === 1 ? [{ id: attacker.id, action: 'move', to: port }] : hold(view).orders,
          missions: [{ id: view.availableShips[0], action: 'land', target: port }] }
      }
    }
    if (view.stage === 'orders' && seat.id === 'F2') {
      if (view.turn === 1) return { ...hold(view), missions: [{ id: view.availableShips[0], action: 'support', target: defender.id }] }
      if (view.turn === 2) return { orders: [{ id: defender.id, action: 'move', to: find('Calm Estuary') }] }
    }
    if (view.stage === 'orders') return hold(view)
    if (view.stage === 'supply') return { build: [], remove: [] }
    if (view.stage === 'notebook') {
      reports.push(seat.id)
      assert.ok(view.results.every(event => event.outcomes?.every(result => result.unit.owner === seat.id) ?? true))
      assert.ok(view.results.every(event => event.captures?.every(capture => capture.owner === seat.id) ?? true))
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  assert.deepEqual(reports, ['F1', 'F2'])
  const first = match.events.find(event => event.type === 'moves')
  assert.equal(first.outcomes.find(item => item.unit.id === attacker.id).result, 'blocked')
  assert.ok(first.snapshot.armies.some(unit => unit.id === defender.id && unit.at === port))
  const missions = match.events.filter(event => event.type === 'missions')
  assert.deepEqual(missions[0].bouncedLandings, [{ ship: 'F1-S1', at: port }])
  assert.equal(missions[1].landings[0].unit.at, port)
  assert.equal(match.owners[port], 'F1')
})

test('a blind Umbria retreat into a hidden army disbands without overlapping units', async () => {
  const match = createCampaign(seats.slice(0, 2), { planets: 1, customPlanets: ['umbria'], maxYears: 1, diplomacy: false })
  const [planet] = match.board.planets
  const find = name => planet.surface.find(at => match.board.regions[at].name === name)
  const origin = find('Ashen Meadow')
  const escape = find('Aurora Gleams')
  match.openingComplete = true
  match.owners[find('Calm Estuary')] = 'F1'
  match.owners[find('Dusk Town')] = match.owners[find('Black Overlook')] = 'F2'
  match.armies = [army('F1-A1', 'F1', origin), army('F2-A1', 'F2', find('Decayed Forest')), army('F2-A2', 'F2', escape)]
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: seat.id === 'F2' ? { [view.ships[0]]: planet.id } : {} }
    if (view.stage === 'orders' && view.turn === 1 && seat.id === 'F2') return {
      orders: [{ id: 'F2-A1', action: 'move', to: origin }, { id: 'F2-A2', action: 'hold' }],
      missions: [{ id: view.availableShips[0], action: 'support', target: 'F2-A1' }],
    }
    if (view.stage === 'orders') return hold(view)
    if (view.stage === 'retreats') {
      assert.ok(view.menu[0].options.includes(escape))
      assert.deepEqual(view.armies, [])
      return { retreats: [{ id: 'F1-A1', to: escape }] }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  const retreat = match.events.find(event => event.type === 'retreats')
  assert.equal(retreat.outcomes[0].result, 'disbanded')
  assert.deepEqual(retreat.snapshot.armies.filter(unit => unit.at === escape).map(unit => unit.id), ['F2-A2'])
})

test('Planet Maker v2 colors preserve painted hexes and follow terrain changes', () => {
  const [data] = loadCustomPlanets(['ganymede'])
  const basin = data.source.markers.special.find(marker => marker.label === 'Flooding')
  const other = data.source.regions.find(region => region.bodyId === basin.bodyId && !region.impassable).hexes[0]
  data.source.hexPalette = { planetClear: '#497439', planetObstruct: '#002766', extra1: '#2acadf', moonClear: 'invalid' }
  data.source.hexColors = {
    [basin.bodyId + ':' + basin.q + ',' + basin.r]: 'extra1',
    [basin.bodyId + ':' + other.q + ',' + other.r]: '#bbb',
  }
  const { planet, regions } = compileCustomPlanet(data, 'P1')
  const fill = terrainColors(planet, planet.biome)
  const flooded = planet.hexes.find(hex => hex.bodyId === basin.bodyId && hex.q === basin.q && hex.r === basin.r)
  const clear = planet.hexes.find(hex => hex.bodyId === basin.bodyId && hex.q === other.q && hex.r === other.r)
  assert.equal(planet.hexPalette.moonClear, undefined)
  assert.equal(fill(flooded, regions[flooded.region], 'ocean'), '#2acadf')
  assert.equal(fill(flooded, regions[flooded.region], 'land'), '#497439')
  assert.equal(fill(clear, regions[clear.region], 'land'), '#bbb')
  assert.equal(fill(clear, regions[clear.region], 'ocean'), '#002766')
  delete data.source.hexPalette
  delete data.source.hexColors
  const legacy = compileCustomPlanet(data, 'P1')
  assert.equal(legacy.planet.hexPalette, undefined)
  assert.ok(legacy.planet.hexes.every(hex => !hex.color))
})

test('custom worlds preserve authored geometry, paired gateways and opening limits', async () => {
  const match = createCampaign(seats, { seed: 'custom-worlds', customPlanets, maxYears: 1 })
  const { board } = match
  assert.deepEqual(board.planets.map(world => [world.name, world.hexes.length, world.maxStartingFactions]),
    [['Aquarius', 127, 4], ['Arrakis', 68, 3], ['Phobos', 74, 2], ['Piety', 127, 4]])
  assert.equal(board.gateways.length, 5)
  assert.equal(new Set(board.gateways.flat()).size, 10)
  const phobos = board.planets[2]
  assert.equal(phobos.hexes.filter(cell => cell.q === 0 && cell.r === 0).length, 2)
  const [griffin, mantacore] = board.gateways.find(([at]) => board.regions[at].planet === phobos.id)
  assert.notEqual(board.regions[griffin].bodyId, board.regions[mantacore].bodyId)
  for (const at of phobos.surface) {
    const otherBody = board.ground[at].filter(to => board.regions[to].bodyId !== board.regions[at].bodyId)
    assert.deepEqual(otherBody, at === griffin ? [mantacore] : at === mantacore ? [griffin] : [])
  }
  const [throne] = sites(board, board.planets[3], 'throne')
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'claim') assert.ok(!view.sites.includes(throne))
    return view.stage === 'orders' ? hold(view) : campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  for (const world of board.planets) {
    assert.equal(match.events.filter(event => event.type === 'openingClaim' && event.planet === world.id).length,
      world.maxStartingFactions)
  }
  const mixed = createCampaign(seats, { customPlanets: ['arrakis'], planets: 5, gateways: 2 }).board
  assert.equal(mixed.planets.length, 5)
  assert.equal(mixed.gateways.length, 4)
})

test('authored worlds need nine and eleven starting metropolises for five and six factions', () => {
  const [data] = loadCustomPlanets(['aquarius'])
  const extraSites = ['Rocky Shores', 'Mermaid Forest', 'Volcanic Crags', 'Siren Shores'].map(name => {
    const region = data.source.regions.find(region => region.name === name)
    return { ...region.hexes[0], bodyId: region.bodyId, regionId: region.id }
  })
  data.source.maxStartingFactions = 5
  assert.throws(() => compileCustomPlanet(data, 'P1'), /starting factions must be an integer from 1 to 4/)
  data.source.markers.metropolises.push(...extraSites.slice(0, 2))
  assert.equal(compileCustomPlanet(data, 'P1').planet.maxStartingFactions, 5)
  data.source.maxStartingFactions = 6
  assert.throws(() => compileCustomPlanet(data, 'P1'), /starting factions must be an integer from 1 to 5/)
  data.source.markers.metropolises.push(...extraSites.slice(2))
  assert.equal(compileCustomPlanet(data, 'P1').planet.maxStartingFactions, 6)
})

test('Pendulum preserves both authored gates in Equilibrium with standard campaign rules', async () => {
  const match = createCampaign(seats.slice(0, 3), { planets: 2, customPlanets: ['phobos', 'pendulum'], maxYears: 1 })
  const { board } = match
  const planet = board.planets.find(world => world.name === 'Pendulum')
  const center = planet.surface.find(at => board.regions[at].name === 'Equilibrium')
  assert.equal(planet.maxStartingFactions, 3)
  assert.deepEqual(planet.bodies.map(body => body.name), ['Pendulum', 'Lockstep', 'Gimbal'])
  assert.equal(planet.effects, undefined)
  assert.ok(planet.surface.every(at => !board.regions[at].special))
  const inputs = planet.hexes.filter(hex => hex.resource === 'gateway' && hex.region === center)
  assert.equal(inputs.length, 2)
  assert.notEqual(inputs[0].gatewayPair, inputs[1].gatewayPair)
  const partners = inputs.map(hex => board.gateways[hex.gatewayPair].find(at => at !== center))
  assert.deepEqual(partners.map(at => board.regions[at].name), ['Tidal Lock A', 'Tidal Lock B'])
  assert.ok(partners.every(at => board.ground[center].includes(at) && board.ground[at].includes(center)))
  assert.equal(board.gateways.filter(pair => pair.every(at => board.regions[at].planet === planet.id)).length, 3)
  await playCampaign(match, campaignDemo)
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  assert.equal(match.events.filter(event => event.type === 'openingClaim' && event.planet === planet.id).length, 3)
})

test('Arrakis spice persists across years, contributes fleet slots, and is destroyed by Turn 4 sandworms', async () => {
  const match = createCampaign(seats, { seed: 'custom-campaign', customPlanets, maxYears: 5 })
  const { board } = match
  const arrakis = board.planets[1]
  const desert = arrakis.surface.find(at => board.regions[at].name === 'Arsunt Desert')
  const marked = sites(board, arrakis, 'spice')
  const home = arrakis.surface.find(at => board.regions[at].name === 'Sietch Tabr')
  match.openingComplete = true
  match.owners = { ...match.owners, [desert]: 'F1', [home]: 'F1' }
  match.armies = [army('F1-A1', 'F1', desert)]
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage === 'supply') return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    return view.stage === 'orders' ? hold(view) : campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  const blows = match.events.filter(event => event.type === 'spiceBlow')
  const worms = match.events.filter(event => event.type === 'sandworms')
  assert.equal(blows.length, 5)
  assert.equal(blows[0].at, desert)
  for (const [i, event] of worms.entries()) {
    assert.equal(event.year, i + 1)
    assert.equal(event.turn, 4)
    assert.equal(new Set(event.strikes.map(strike => strike.at)).size, 2)
    assert.ok(event.strikes.every(strike => marked.includes(strike.at)))
  }
  assert.equal(worms[0].snapshot.regionChanges[desert].spiceStarports, 2)
  const hit = worms[1].strikes.find(strike => strike.at === desert)
  assert.equal(hit.spiceStarports, 2)
  assert.deepEqual(hit.lost.map(unit => unit.id), ['F1-A1'])
  assert.equal(worms[1].snapshot.owners[desert], null)
  assert.ok(!worms[1].snapshot.regionChanges[desert])
  assert.equal(blows[4].spiceStarports, 4)
  assert.equal(worms[4].strikes.find(strike => strike.at === blows[4].at).spiceStarports, 4)
  const alphaFleet = event => event.snapshot.fleet.filter(ship => ship.owner === 'F1').length
  assert.equal(alphaFleet(match.events.find(event => event.type === 'deployments')), 3)
  assert.equal(alphaFleet(match.events.find(event => event.type === 'fleet' && event.year === 2)), 0)
})

test('Aquarius fords close and reopen on the two-year cycle and new routes appear in order menus', async () => {
  const match = createCampaign(seats, { seed: 'custom-campaign', customPlanets, maxYears: 5 })
  const { board } = match
  const aquarius = board.planets[0]
  const fords = sites(board, aquarius, 'ford')
  const flood = fords.find(at => board.regions[at].terrain === 'land')
  const dry = fords.find(at => board.regions[at].terrain !== 'land'
    && board.ground[at].some(to => board.regions[to].terrain === 'land' && !fords.includes(to)))
  const adjacent = board.ground[dry].find(at => board.regions[at].terrain === 'land' && !fords.includes(at))
  const metros = aquarius.surface.filter(at => board.regions[at].metro).slice(0, 2)
  match.openingComplete = true
  for (const at of [...metros, flood, adjacent]) match.owners[at] = 'F1'
  match.armies = [army('F1-A1', 'F1', flood), army('F1-A2', 'F1', adjacent)]
  const crossings = []
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage === 'supply') return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    if (view.stage === 'orders') {
      if (view.turn === 1) crossings.push(view.menu.find(unit => unit.at === adjacent).options
        .some(option => option.action === 'move' && option.to === dry))
      return hold(view)
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.deepEqual(crossings, [false, false, true, true, false])
  const tides = match.events.filter(event => event.type === 'tide')
  assert.deepEqual(tides.map(event => [event.year, event.turn]), [[3, 0], [5, 0]])
  assert.ok(tides[0].closed.includes(flood) && tides[0].opened.includes(dry))
  assert.deepEqual(tides[0].lost.map(unit => unit.id), ['F1-A1'])
  assert.equal(tides[0].snapshot.owners[flood], null)
  assert.deepEqual(tides[1].opened, tides[0].closed)
})

test('a faction can replace its last flooded army at a controlled metropolis without a local fleet', async () => {
  const match = createCampaign(seats, { seed: 'flood-rebuild', customPlanets: ['aquarius'], maxYears: 3 })
  const { board } = match
  const aquarius = board.planets[0]
  const ford = sites(board, aquarius, 'ford').find(at => board.regions[at].terrain === 'land')
  const [home, dormant] = aquarius.surface.filter(at => board.regions[at].metro)
  match.openingComplete = true
  match.owners[home] = match.owners[ford] = 'F1'
  match.owners[dormant] = 'F2'
  const flooded = army('F1-A1', 'F1', ford)
  match.armies = [flooded]
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    assert.notEqual(view.stage, 'supply')
    return view.stage === 'orders' ? hold(view) : campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  const tide = match.events.find(event => event.type === 'tide')
  assert.deepEqual(tide.lost, [flooded])
  assert.ok(!tide.snapshot.armies.some(unit => unit.owner === 'F1'))
  assert.equal(tide.snapshot.regionChanges[ford].terrain, 'ocean')
  const replacement = army('F1-A2', 'F1', home)
  const supplies = match.events.filter(event => event.type === 'supply')
  assert.deepEqual(supplies.map(({ year, turn }) => [year, turn]), [[1, 0], [3, 0]])
  assert.deepEqual(supplies[0].builds, [army('F2-A1', 'F2', dormant)])
  assert.deepEqual(supplies[1].builds, [replacement])
  assert.ok(supplies[1].seq < match.events.find(event => event.year === 3 && event.type === 'deployments').seq)
})

test('Ganymede opens and floods both tidal basins in the same yearly event', async () => {
  const match = createCampaign(seats, { seed: 'ganymede-tides', customPlanets: ['ganymede', 'aquarius'], maxYears: 4 })
  const { board } = match
  const [ganymede, aquarius] = board.planets
  const basins = sites(board, ganymede, 'tidalBasin')
  assert.deepEqual(basins.map(at => board.regions[at].name), ['East Tidal Basin', 'West Tidal Basin'])
  assert.ok(basins.every(at => board.regions[at].terrain === 'ocean'))
  const homes = ['Basin Highlands', 'Ice Flats'].map(name => ganymede.surface.find(at => board.regions[at].name === name))
  match.openingComplete = true
  match.owners[homes[0]] = 'F1'
  match.owners[homes[1]] = 'F2'
  match.armies = homes.map((at, i) => army('F' + (i + 1) + '-A1', 'F' + (i + 1), at))
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage === 'orders' && view.planet.id === ganymede.id) {
      const i = seats.findIndex(other => other.id === seat.id)
      const menu = view.menu.find(unit => unit.at === homes[i])
      if (view.turn === 1 && menu) {
        const crossings = menu.options.filter(option => option.action === 'move' && basins.includes(option.to))
        assert.equal(crossings.length, view.year % 2 === 0 ? 2 : 0)
        if (view.year === 2) return { orders: [{ id: menu.id, action: 'move', to: basins[i] }] }
      }
      return hold(view)
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const tides = match.events.filter(event => event.type === 'tide' && event.planet === ganymede.id)
  assert.deepEqual(tides.map(event => [event.year, event.opened, event.closed]), [
    [2, basins, []], [3, [], basins], [4, basins, []],
  ])
  assert.deepEqual(tides[1].lost.map(unit => unit.id), ['F1-A1', 'F2-A1'])
  assert.ok(basins.every(at => tides[1].snapshot.owners[at] === null))
  const replacements = match.events.find(event => event.type === 'supply' && event.year === 3)
  assert.deepEqual(replacements.builds.map(unit => unit.at), homes)
  const oceanFords = match.events.filter(event => event.type === 'tide' && event.planet === aquarius.id)
  assert.deepEqual(oceanFords.map(event => event.year), [3])
  assert.ok(oceanFords[0].opened.length && oceanFords[0].closed.length)
})

test('Piety requires four full turns holding the Throne and orbit cannot tilt a Throne battle', async () => {
  const match = createCampaign(seats, { seed: 'throne', customPlanets: ['piety'], maxYears: 2 })
  const { board } = match
  const piety = board.planets[0]
  const [throne] = sites(board, piety, 'throne')
  const [from, rival] = board.ground[throne]
  match.openingComplete = true
  match.armies = [army('F1-A1', 'F1', from), army('F2-A1', 'F2', rival)]
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: seat.id === 'F1' ? { [view.ships[0]]: piety.id } : {} }
    if (view.stage === 'orders') {
      assert.match(view.planet.rules.join(' '), /four full turns/)
      if (view.year === 2 && view.turn === 2 && seat.id === 'F1') {
        assert.deepEqual(view.planet.throneObjective, { region: throne, turnsRequired: 4, holder: 'F1', turnsHeld: 3 })
      }
      const enterThrone = view.year === 1 && (view.turn === 1 || (view.turn === 2 && seat.id === 'F1'))
      return {
        orders: view.menu.map(({ id }) => ({ id, ...(enterThrone ? { action: 'move', to: throne } : { action: 'hold' }) })),
        missions: view.availableShips?.length && view.supportable.includes('F1-A1')
          ? [{ id: view.availableShips[0], action: 'support', target: 'F1-A1' }] : [],
      }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.deepEqual(match.events.filter(event => event.type === 'fallback'), [])
  const firstTransit = match.events.find(event => event.type === 'moves')
  assert.equal(firstTransit.outcomes.find(outcome => outcome.unit.id === 'F1-A1').result, 'blocked')
  const firstClaim = match.events.find(event => event.type === 'settlement')
  assert.equal(firstClaim.snapshot.owners[throne], 'F1')
  assert.equal(firstClaim.snapshot.throneHolds[throne].turnsHeld, 0)
  assert.deepEqual(firstClaim.victories, [])
  const victory = match.events.find(event => event.type === 'settlement' && event.victories.length)
  assert.deepEqual([victory.year, victory.turn], [2, 2])
  assert.deepEqual(victory.victories, [{ planet: piety.id, winner: 'F1' }])
  assert.equal(victory.snapshot.throneHolds[throne].turnsHeld, 4)
})

test('leaving the Throne restarts the hold even if the same faction retains ownership', async () => {
  const match = createCampaign(seats, { planets: 1, customPlanets: ['piety'], maxYears: 2, diplomacy: false })
  const [piety] = match.board.planets
  const [throne] = sites(match.board, piety, 'throne')
  const [approach] = match.board.ground[throne]
  match.openingComplete = true
  match.armies = [army('F1-A1', 'F1', approach)]
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    const to = view.year === 1 ? { 1: throne, 3: approach, 4: throne }[view.turn] : undefined
    return to ? { orders: [{ id: 'F1-A1', action: 'move', to }] } : hold(view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.deepEqual(match.events.filter(event => event.type === 'fallback'), [])
  const vacancy = match.events.find(event => event.type === 'moves' && event.year === 1 && event.turn === 3)
  assert.equal(vacancy.snapshot.owners[throne], 'F1')
  assert.equal(vacancy.snapshot.throneHolds[throne], undefined)
  const victory = match.events.find(event => event.type === 'settlement' && event.victories.length)
  assert.deepEqual([victory.year, victory.turn], [2, 4])
  assert.deepEqual(match.winners, ['F1'])
})

test('a three-faction single-planet campaign ends when its sole world is secured', async () => {
  const threeSeats = seats.slice(0, 3)
  const generated = createCampaign(threeSeats, { seed: 'single-generated', planets: 1, maxYears: 1 })
  assert.equal(generated.board.planets.length, 1)
  assert.deepEqual(generated.board.gateways, [])
  await playCampaign(generated, (seat, view) => {
    assert.equal(view.planetsToWin, 1)
    assert.notEqual(view.stage, 'preferences')
    return view.stage === 'orders' ? hold(view) : campaignDemo(seat, view)
  })
  assert.equal(generated.status, 'finished', generated.events.at(-1)?.message)
  assert.deepEqual(new Set(generated.events.filter(event => event.type === 'openingClaim').map(event => event.seat)),
    new Set(threeSeats.map(seat => seat.id)))

  const match = createCampaign(threeSeats, { seed: 'single-piety', planets: 1, customPlanets: ['piety'], maxYears: 3 })
  const piety = match.board.planets[0]
  const [throne] = sites(match.board, piety, 'throne')
  match.openingComplete = true
  match.armies = [army('F1-A1', 'F1', match.board.ground[throne][0])]
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage === 'orders' && view.year === 1 && view.turn === 1) {
      return { orders: [{ id: 'F1-A1', action: 'move', to: throne }] }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.deepEqual(match.won, { [piety.id]: 'F1' })
  assert.deepEqual(match.winners, ['F1'])
  assert.equal(match.year, 2)
  assert.equal(match.turn, 2)
  assert.throws(() => createCampaign(threeSeats, { planets: 1, customPlanets: ['phobos'] }), /2 starting slots for 3 factions/)
})

test('both Bastion worlds have independent scripted ground forces outside diplomacy', async () => {
  const match = createCampaign(seats, { seed: 'bastion-3-check', customPlanets: ['bastion-3', 'bastion-9'], maxYears: 2 })
  const bastions = match.board.planets.filter(planet => planet.natives)
  const nativeIds = new Set(bastions.map(planet => planet.natives.id))
  assert.equal(nativeIds.size, 2)
  assert.deepEqual(bastions.map(planet => planet.maxStartingFactions), [2, 4])
  const bastion3 = bastions[0]
  assert.deepEqual(bastion3.natives.hubs.map(at => match.board.regions[at].name), ['North Flak Battery', 'South Flak Battery'])
  assert.ok(bastion3.natives.hubs.every(at => match.board.regions[at].starport))
  for (const { natives } of bastions) {
    assert.equal(natives.hubs.length, 2)
    assert.deepEqual(match.armies.filter(unit => unit.owner === natives.id).map(unit => unit.at), natives.hubs)
    assert.ok(natives.hubs.every(at => match.owners[at] === natives.id))
  }
  await playCampaign(match, (seat, view) => {
    assert.ok(!nativeIds.has(seat.id))
    assert.ok(!view.recipients?.some(id => nativeIds.has(id)))
    if (view.stage === 'claim') {
      const natives = bastions.find(planet => planet.id === view.planet.id)?.natives
      assert.ok(view.sites.every(at => !natives?.hubs.includes(at)))
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const moves = match.events.filter(event => event.type === 'moves').flatMap(event => event.outcomes)
  const captures = match.events.filter(event => event.type === 'settlement').flatMap(event => event.captures)
  for (const planet of bastions) {
    assert.ok(moves.some(outcome => outcome.unit.owner === planet.natives.id && outcome.result === 'advanced'))
    assert.ok(captures.some(capture => capture.owner === planet.natives.id && planet.surface.includes(capture.at)))
  }
  assert.ok(match.events.filter(event => event.snapshot).every(event =>
    event.snapshot.fleet.every(ship => !nativeIds.has(ship.owner))))
})

test('capturing a Defense Hub reduces native supply even if the natives hold regular resource regions', async () => {
  const match = createCampaign(seats, { seed: 'bastion-supply', customPlanets: ['bastion-9'], maxYears: 1 })
  const { board } = match
  const bastion = board.planets[0]
  const { natives } = bastion
  const findRegion = name => bastion.surface.find(at => board.regions[at].name === name)
  const core = findRegion('Bastion Core')
  const from = findRegion('Bramblefen')
  assert.equal(board.regions[core].starportCount, 2)
  match.openingComplete = true
  match.owners[from] = 'F1'
  match.owners[findRegion('Collapsed Relay')] = natives.id
  match.owners[findRegion('Derelict Factory')] = natives.id
  match.armies.push(army('F1-A1', 'F1', from))
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: seat.id === 'F1' ? { [view.ships[0]]: bastion.id } : {} }
    if (view.stage === 'orders') {
      const orders = view.turn === 1 ? [{ id: 'F1-A1', action: 'move', to: core }] : hold(view).orders
      return { orders, missions: view.availableShips?.length ? [{ id: view.availableShips[0], action: 'support', target: 'F1-A1' }] : [] }
    }
    if (view.stage === 'supply') return { build: [], remove: [] }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const capture = match.events.find(event => event.type === 'settlement' && event.turn === 2)
  assert.equal(capture.snapshot.owners[core], 'F1')
  const supply = match.events.find(event => event.type === 'supply' && event.turn === 2)
  assert.equal(supply.snapshot.armies.filter(unit => unit.owner === natives.id).length, 1)
  assert.ok(supply.removed.some(id => id.startsWith(natives.id + '-A')))
  assert.equal(match.fleet.filter(ship => ship.owner === 'F1').length, 2)
  assert.ok(!match.fleet.some(ship => ship.owner === natives.id))
})

for (const [customId, metroCount] of [['bastion-3', 3], ['bastion-9', 7]]) test(customId + ' can be secured while natives hold both Hubs', async () => {
  const match = createCampaign(seats, { seed: 'bastion-victory', customPlanets: [customId], maxYears: 1 })
  const { board } = match
  const bastion = board.planets[0]
  match.openingComplete = true
  const objectives = bastion.surface.filter(at => board.regions[at].metro && !bastion.natives.hubs.includes(at))
  assert.equal(objectives.length, metroCount)
  for (const [index, at] of objectives.entries()) {
    match.owners[at] = 'F1'
    match.armies.push(army('F1-A' + (index + 1), 'F1', at))
  }
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return { deployments: {} }
    return view.stage === 'orders' ? hold(view) : campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  const victory = match.events.find(event => event.type === 'settlement' && event.victories.length)
  assert.equal(victory.turn, 2)
  assert.deepEqual(victory.victories, [{ planet: bastion.id, winner: 'F1' }])
  assert.ok(bastion.natives.hubs.every(at => match.events[0].snapshot.owners[at] === bastion.natives.id))
  assert.ok(!victory.captures.some(capture => bastion.natives.hubs.includes(capture.at)))
})

test('Gundhimir Singh preserves the moon gateways and applies Shroom allegiance through Turn 4 Settlement', async () => {
  const match = createCampaign(seats, { seed: 'shroom-allegiance', customPlanets: ['gundhimir-singh'], maxYears: 1 })
  const { board } = match
  const world = board.planets[0]
  const [shroom] = sites(board, world, 'spores')
  assert.equal(world.name, 'Gundhimir Singh')
  assert.equal(world.maxStartingFactions, 3)
  assert.equal(world.hexes.length, 68)
  assert.equal(board.regions[shroom].name, 'The Great Shroom')
  const moonPairs = board.gateways.filter(pair => pair.every(at => board.regions[at].planet === world.id))
  assert.deepEqual(moonPairs.map(pair => pair.map(at => board.regions[at].name)),
    [['South Pole', 'Rotting Roots'], ['North Pole', 'Trippy Sound']])
  assert.ok(moonPairs.every(([from, to]) => board.ground[from].includes(to) && board.ground[to].includes(from)))

  const [supporter, destination, outsider] = board.ground[shroom].filter(at => !board.regions[at].metro)
  const metros = world.surface.filter(at => board.regions[at].metro)
  match.openingComplete = true
  for (const [i, owner] of ['F1', 'F2', 'F3'].entries()) match.owners[metros[i]] = owner
  const occupyingArmy = army('F1-A1', 'F1', shroom)
  const supportingArmy = army('F2-A1', 'F2', supporter)
  const unrelatedArmy = army('F3-A1', 'F3', outsider)
  match.armies = [occupyingArmy, supportingArmy, unrelatedArmy]
  let commander
  let shipCommander
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') return {
      deployments: ['F1', 'F3'].includes(seat.id) ? { [view.ships[0]]: world.id } : {},
    }
    if (view.stage === 'orders') {
      let missions = []
      if (view.availableShips?.length) {
        if (view.turn === 3) {
          if (view.availableShips.includes('F1-S1')) shipCommander = seat.id
        } else {
          const target = seat.id === 'F1' ? occupyingArmy.id : unrelatedArmy.id
          missions = [{ id: view.availableShips[0], action: 'support', target }]
        }
      }
      return { missions, orders: view.menu.map(({ id }) => {
        if (view.turn === 2 && id === supportingArmy.id) return { id, action: 'support', unit: occupyingArmy.id, to: shroom }
        if (view.turn === 3 && id === occupyingArmy.id) {
          commander = seat.id
          return { id, action: 'move', to: destination }
        }
        return { id, action: 'hold' }
      }) }
    }
    if (view.stage === 'supply') return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const exposure = match.events.find(event => event.type === 'spores')
  assert.equal(exposure.turn, 2)
  assert.equal(exposure.planet, world.id)
  assert.deepEqual(exposure.changes.map(change => change.id), ['F1-A1', 'F2-A1', 'F1-S1'])
  for (const { from, to } of exposure.changes) {
    assert.notEqual(from, to)
    assert.ok(['F1', 'F2', 'F3'].includes(to))
  }
  assert.equal(commander, exposure.changes.find(change => change.id === 'F1-A1').to)
  assert.equal(shipCommander, exposure.changes.find(change => change.id === 'F1-S1').to)
  const recovered = match.events.find(event => event.type === 'sporesCleared')
  assert.equal(recovered.turn, 4)
  assert.deepEqual(recovered.changes, exposure.changes.map(({ id, from, to }) => ({ id, from: to, to: from })))
  assert.equal(recovered.snapshot.owners[destination], commander)
  assert.deepEqual(recovered.snapshot.armies.find(unit => unit.id === occupyingArmy.id), { ...occupyingArmy, at: destination })
  assert.ok(![...match.armies, ...match.fleet].some(unit => unit.originalOwner))
})
