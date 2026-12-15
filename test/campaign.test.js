import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCampaign, playCampaign, publicCampaign } from '../lib/campaign.js'
import { campaignDemo, campaignMessages, campaignSchema } from '../lib/campaign-players.js'
import { createSeats, loadPlayers } from '../lib/players.js'
import { resolveMoves } from '../lib/rules.js'

const seats = createSeats(['Alpha', 'Beta', 'Gamma'])
const hold = id => ({ id, action: 'hold' })
const piece = (id, owner, at) => ({ id, owner, at, type: 'army' })

test('seeded planetary maps partition contiguous hexes and connect paired gateway regions', () => {
  const options = { seed: 'hex-network', planets: 4, gateways: 4 }
  const match = createCampaign(seats, options)
  assert.deepEqual(match, createCampaign(seats, options))
  const { board, owners, armies, fleet } = match
  const gateways = new Set(board.gateways.flat())
  const directions = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
  for (const planet of board.planets) {
    const group = new Map()
    const byCoordinate = new Map()
    for (const hex of planet.hexes) {
      group.set(hex.region, [...(group.get(hex.region) ?? []), hex])
      byCoordinate.set(hex.q + ',' + hex.r, hex)
    }
    assert.ok([...group.values()].some(hexes => hexes.length > 1))
    assert.equal(byCoordinate.size, planet.hexes.length)
    assert.equal(planet.surface.filter(at => gateways.has(at)).length, 2)
    for (const [id, hexes] of group) {
      const region = board.regions[id]
      const resources = hexes.map(hex => hex.resource).filter(Boolean)
      assert.equal(new Set(resources).size, resources.length)
      assert.equal(resources.includes('metro'), !!region.metro)
      assert.equal(resources.includes('starport'), !!region.starport)
      assert.equal(resources.includes('gateway'), gateways.has(id))
      const cells = new Set(hexes.map(({ q, r }) => q + ',' + r))
      const connected = [[hexes[0].q, hexes[0].r]]
      cells.delete(hexes[0].q + ',' + hexes[0].r)
      for (const [q, r] of connected) {
        for (const [dq, dr] of directions) {
          if (cells.delete((q + dq) + ',' + (r + dr))) connected.push([q + dq, r + dr])
          if (gateways.has(id)) {
            const neighbor = byCoordinate.get((q + dq) + ',' + (r + dr))?.region
            assert.ok(neighbor === id || !gateways.has(neighbor))
          }
        }
      }
      assert.equal(cells.size, 0)
      if (region.terrain === 'land') {
        assert.ok(hexes.length >= 2 || region.metro)
      } else {
        assert.equal(resources.length, 0)
        assert.ok(!Object.hasOwn(owners, id))
        assert.ok(!Object.hasOwn(board.ground, id))
      }
    }
    const metros = planet.surface.filter(at => board.regions[at].metro).length
    assert.ok(metros >= 3 && metros <= 7)
    assert.equal(planet.surface.filter(at => board.regions[at].starport).length, 3)
    assert.ok(planet.surface.every(at => owners[at] === null))
  }
  assert.equal(gateways.size, 8)
  for (const [from, to] of board.gateways) {
    assert.notEqual(board.regions[from].planet, board.regions[to].planet)
    assert.ok(board.ground[from].includes(to) && board.ground[to].includes(from))
  }
  assert.deepEqual(armies, [])
  assert.deepEqual(fleet, [])
})

for (const [count, metros] of [[5, 9], [6, 11]]) {
  test(`${count} factions can start on one world with three imperial and two local rounds`, async () => {
    const roster = createSeats(Array.from({ length: count }, (_, index) => `Captain ${index + 1}`))
    const match = createCampaign(roster, { seed: 'large-roster', planets: 1, maxYears: 1 })
    const [planet] = match.board.planets
    assert.equal(planet.surface.filter(at => match.board.regions[at].metro).length, metros)
    await playCampaign(match, (seat, view) => {
      if (view.stage === 'decree') assert.equal(view.planets[0].startingSlots, count)
      if (view.stage === 'imperialConference') assert.equal(view.rounds, 3)
      if (view.stage === 'conference') assert.equal(view.rounds, 2)
      return view.stage === 'orders' ? { orders: view.menu.map(({ id }) => hold(id)) } : campaignDemo(seat, view)
    })
    assert.equal(match.status, 'finished', match.events.at(-1)?.message)
    assert.deepEqual(match.events.filter(event => event.type === 'fallback'), [])
    const claims = match.events.filter(event => event.type === 'openingClaim')
    assert.equal(new Set(claims.map(event => event.at)).size, count)
    assert.deepEqual(claims.map(event => event.seat).sort(), roster.map(seat => seat.id))
    for (const { id } of roster) {
      const decisions = match.events.filter(event => event.type === 'decision' && event.seat === id)
      assert.deepEqual(decisions.filter(event => event.stage === 'imperialConference').map(event => event.round), [1, 2, 3])
      assert.deepEqual(decisions.filter(event => event.stage === 'conference').map(event => [event.turn, event.round]),
        [[1, 1], [1, 2], [3, 1], [3, 2]])
    }
  })
}

test('gateway settings give planets zero, two, or three endpoints', () => {
  const options = { seed: 'hex-network', planets: 4 }
  const degrees = pairs => {
    const { board } = createCampaign(seats, { ...options, gateways: pairs })
    assert.equal(board.gateways.length, pairs)
    const endpoints = board.gateways.flat()
    return board.planets.map(planet => endpoints.filter(at => board.regions[at].planet === planet.id).length).sort()
  }
  assert.deepEqual(degrees(0), [0, 0, 0, 0])
  assert.deepEqual(degrees(2), [0, 0, 2, 2])
  assert.deepEqual(degrees(6), [3, 3, 3, 3])
  assert.throws(() => createCampaign(seats, { ...options, gateways: 1 }), /at least two gateway pairs/)
})

test('obstacle quotas apply per planet and preserve strategic regions and land access', () => {
  const options = { seed: 'terrain-budget', planets: 4, gateways: 2 }
  const clear = createCampaign(seats, { ...options, obstaclePercent: 0 }).board
  const rugged = createCampaign(seats, { ...options, obstaclePercent: 35 }).board
  assert.deepEqual(clear.gateways, rugged.gateways)
  for (const [i, planet] of rugged.planets.entries()) {
    assert.deepEqual(clear.planets[i].hexes, planet.hexes)
    assert.ok(clear.planets[i].hexes.every(hex => clear.regions[hex.region].terrain === 'land'))
    const blocked = planet.hexes.filter(hex => rugged.regions[hex.region].terrain !== 'land')
    assert.ok(blocked.length > 0 && blocked.length <= Math.floor(planet.hexes.length * 0.35))
    assert.ok(blocked.every(hex => !hex.resource))
    const surface = new Set(planet.surface)
    const reachable = new Set([planet.surface[0]])
    for (const at of reachable) {
      for (const next of rugged.ground[at]) if (surface.has(next)) reachable.add(next)
    }
    assert.deepEqual(reachable, surface)
  }
})

test('opening decrees precede private rankings and Admirals claim metropolises in preference order', async () => {
  const players = createSeats(['Alpha', 'Beta', 'Gamma', 'Delta'])
  const match = createCampaign(players, { seed: 'opening-priority', planets: 5, gateways: 3, maxYears: 1, diplomacy: false })
  const rankings = {
    F1: [1, 2, 3, 4, 5], F2: [2, 1, 3, 4, 5], F3: [3, 4, 1, 2, 5], F4: [4, 3, 2, 1, 5],
  }
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'preferences') {
      assert.deepEqual(view.decrees.map(decree => decree.from), players.map(player => player.id))
      assert.deepEqual(view.planets.map(planet => planet.number), [1, 2, 3, 4, 5])
      return { preferences: rankings[seat.id] }
    }
    if (view.stage === 'claim') {
      const number = match.board.planets.findIndex(planet => planet.id === view.planet.id) + 1
      assert.equal(view.preference, rankings[seat.id].indexOf(number) + 1)
      assert.ok(view.sites.every(at => view.regions.some(region => region.id === at && !region.owner && region.metro)))
      return { metro: view.sites[0] }
    }
    if (view.stage === 'orders') return { orders: view.menu.map(entry => hold(entry.id)) }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const claims = match.events.filter(event => event.type === 'openingClaim')
  assert.deepEqual(new Set(claims.map(event => event.seat)), new Set(players.map(player => player.id)))
  for (const planet of match.board.planets) {
    const localClaims = claims.filter(event => event.planet === planet.id)
    const metros = planet.surface.filter(at => match.board.regions[at].metro).length
    assert.equal(localClaims.length, metros >= 7 ? 4 : metros >= 5 ? 3 : 2)
    assert.equal(new Set(localClaims.map(event => event.at)).size, localClaims.length)
    assert.equal(new Set(localClaims.map(event => event.seat)).size, localClaims.length)
    assert.deepEqual(localClaims.map(event => event.preference), localClaims.map(event => event.preference).sort())
    for (const { snapshot, at, seat } of localClaims) {
      assert.equal(snapshot.owners[at], seat)
      assert.equal(snapshot.armies.filter(army => army.owner === seat && army.at === at).length, 1)
    }
  }
})

test('imperial trade follows talks, stacks for one year and does not bind a promised partner', async () => {
  const match = createCampaign(seats, { seed: 'rival-shippers', maxYears: 3 })
  for (const region of Object.values(match.board.regions)) delete region.starport
  const trades = [{ from: 'F2', target: 'F1' }, { from: 'F3', target: 'F1' }]
  const promise = 'I will return your trade.'
  const rejections = new Set()
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'imperialConference') {
      assert.equal(view.decrees, undefined)
      if (view.year === 2 && seat.id === 'F1') return { to: 'F2', message: promise }
      if (view.year === 3) assert.deepEqual(view.previousOrders.trades, trades)
    }
    if (view.stage === 'sanction') {
      assert.ok(view.year > 1)
      assert.equal(view.fleetSlots, 0)
      assert.equal(view.trades, undefined)
      assert.ok(!match.events.some(event => event.type === 'tradeAgreements' && event.year === view.year))
      if (view.year === 3) return { sanction: null }
      const schema = campaignSchema(view).properties
      assert.deepEqual(schema.trade.enum, [null, ...view.targets])
      assert.equal(schema.flagship, undefined)
      assert.match(campaignMessages(view)[0].content, /"trade":"faction ID"/)
      assert.equal(view.correspondence.some(entry => entry.message === promise), seat.id !== 'F3')
      const sanction = { target: 'F2', planet: view.eligiblePlanets[0] }
      if (!error) {
        if (seat.id === 'F1') return { sanction: null, trade: 'F1' }
        if (seat.id === 'F2') return { sanction: null, flagship: true, trade: 'F1' }
        return { sanction, trade: 'F1' }
      }
      rejections.add(seat.id)
      if (seat.id === 'F1') {
        assert.match(error, /one other faction/)
        return { sanction }
      }
      assert.match(error, /only one imperial order/)
      return { sanction: null, trade: 'F1' }
    }
    if (view.stage === 'deployment') {
      if (view.year === 1) assert.equal(view.ships.length, 1)
      else {
        assert.equal(view.year, 2)
        assert.equal(seat.id, 'F1')
        assert.deepEqual(view.trades, trades)
        assert.equal(view.ships.length, 2)
        assert.equal(view.sanctions[0].target, 'F2')
      }
      return { deployments: {} }
    }
    if (view.stage === 'orders') return { orders: view.menu.map(({ id }) => hold(id)) }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1).message)
  assert.deepEqual([...rejections], ['F1', 'F2', 'F3'])
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  assert.deepEqual(match.events.filter(event => event.type === 'decree').map(event => event.year), [1, 1, 1])
  assert.deepEqual(match.events.filter(event => event.type === 'deployments').map(event => event.ships.length), [3, 2, 0])
  const decisions = match.events.filter(event => event.type === 'decision' && event.year === 2)
  const talk = decisions.findLast(event => event.stage === 'imperialConference')
  const orders = decisions.filter(event => event.stage === 'sanction')
  const [reveal] = match.events.filter(event => event.type === 'tradeAgreements')
  assert.equal(reveal.forYear, 2)
  assert.deepEqual(reveal.trades, trades)
  assert.ok(talk.seq < orders[0].seq && orders.at(-1).seq < reveal.seq)
  assert.ok(reveal.seq < decisions.find(event => event.stage === 'deployment').seq)
})

test('1 Planet keeps the free starship every year without imperial trade', async () => {
  const match = createCampaign(seats, { gameType: 'planet', seed: 'annual-ship', maxYears: 3 })
  for (const region of Object.values(match.board.regions)) delete region.starport
  await playCampaign(match, (seat, view) => view.stage === 'orders'
    ? { orders: view.menu.map(({ id }) => hold(id)) } : campaignDemo(seat, view))
  assert.equal(match.status, 'finished', match.events.at(-1).message)
  assert.ok(!match.events.some(event => event.stage === 'sanction' || event.type === 'tradeAgreements'))
  const fleets = match.events.filter(event => event.type === 'deployments')
  assert.equal(fleets.length, 3)
  for (const { ships } of fleets) {
    assert.deepEqual(ships.map(ship => ship.owner), seats.map(seat => seat.id))
    assert.ok(ships.every(ship => ship.planet === match.board.planets[0].id))
  }
})

test('yearly deliberations, sanctions, fleet reveals and local speaking limits follow the phase rules', async () => {
  const players = createSeats(['Alpha', 'Beta', 'Gamma', 'Delta'])
  const match = createCampaign(players, { seed: 'annual-phases', gateways: 0, maxYears: 3 })
  const { board } = match
  const [two, three, four, reserveWorld] = board.planets
  match.openingComplete = true
  for (const [planet, count] of [[two, 2], [three, 3], [four, 3]]) {
    const metros = planet.surface.filter(at => board.regions[at].metro)
    // Leave at least one unclaimed metropolis to keep the world open.
    for (const [i, seat] of players.slice(0, count).entries()) {
      const at = metros[i]
      match.owners[at] = seat.id
      match.armies.push(piece(seat.id + '-A' + planet.id.slice(1), seat.id, at))
    }
  }
  match.owners[reserveWorld.surface.find(at => board.regions[at].starport && !board.regions[at].metro)] = 'F4'
  const privateText = 'Private fleet request for Beta'
  const localRounds = new Map()
  const briefingYears = []
  let rejected = false
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'imperialConference') {
      assert.equal(view.rounds, 2)
      if (view.round === 1 && seat.id === 'F1') return { to: 'F2', message: privateText }
      assert.equal(view.correspondence.some(message => message.message === privateText), ['F1', 'F2'].includes(seat.id))
      return { to: 'all', message: seat.name + ' is considering a pact.' }
    }
    if (view.stage === 'sanction') {
      assert.ok(view.year >= 2)
      if (seat.id === 'F2') return { sanction: null, trade: 'F4' }
      return { sanction: view.year === 2 && seat.id === 'F1' ? { target: 'F4', planet: four.id } : null }
    }
    if (view.stage === 'deployment') {
      assert.ok(!Object.hasOwn(view, 'deployedFleet'))
      if (seat.id !== 'F4') return { deployments: {} }
      assert.equal(view.ships.length, 2)
      assert.equal(view.eligiblePlanets.includes(four.id), view.year !== 2)
      if (view.year === 2 && error) {
        rejected = true
        return { deployments: {} }
      }
      return { deployments: Object.fromEntries(view.ships.map(ship => [ship, four.id])) }
    }
    if (view.stage === 'briefings' && seat.id === 'F4') {
      briefingYears.push(view.year)
      assert.deepEqual(view.notePlanets.map(planet => planet.id), [four.id])
      assert.equal(view.deployedFleet.filter(ship => ship.owner === 'F4' && ship.planet === four.id).length, 2)
    }
    if (view.stage === 'conference' && view.turn === 1) {
      const key = view.year + '-' + view.planet.id
      localRounds.set(key, [...(localRounds.get(key) ?? []), seat.id + ':' + view.round])
    }
    if (view.stage === 'orders') return { orders: view.menu.map(entry => hold(entry.id)) }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(rejected)
  assert.deepEqual(briefingYears, [1, 3])
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const imperialDecisions = match.events.filter(event => event.type === 'decision' && event.stage === 'imperialConference')
  const singleRound = ['F1:1', 'F2:1', 'F3:1']
  for (let year = 1; year <= 3; year++) {
    assert.deepEqual(imperialDecisions.filter(event => event.year === year).map(event => event.round), [1, 1, 1, 1, 2, 2, 2, 2])
    assert.ok(!localRounds.has(year + '-' + two.id))
    assert.deepEqual(localRounds.get(year + '-' + three.id), singleRound)
    assert.deepEqual(localRounds.get(year + '-' + four.id), year === 2 ? singleRound : [...singleRound, 'F1:2', 'F2:2', 'F3:2', 'F4:2'])
  }
})

test('a multi-hex region has one destination and contests resolve across the whole region', async () => {
  const match = createCampaign(seats, { seed: 'hex-network', gateways: 0, maxYears: 1, diplomacy: false })
  const { board } = match
  const planet = board.planets[0]
  const destination = planet.surface.find(at => board.ground[at].length >= 2
    && planet.hexes.filter(hex => hex.region === at).length > 1)
  assert.ok(destination)
  const [from, flank] = board.ground[destination]
  const hex = planet.hexes.find(cell => cell.region === destination)
  const attacker = piece('F1-A1', 'F1', from)
  const rival = piece('F2-A1', 'F2', flank)
  match.openingComplete = true
  match.armies = [attacker, rival]
  let rejectedHex = false
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    return { orders: view.menu.map(entry => {
      if (view.turn > 2 || (view.turn === 2 && seat.id !== attacker.owner)) return hold(entry.id)
      const moves = entry.options.filter(option => option.action === 'move').map(option => option.to)
      assert.deepEqual(moves, board.ground[entry.at])
      assert.equal(moves.filter(at => at === destination).length, 1)
      if (view.turn === 1 && seat.id === attacker.owner) {
        if (!error) return { id: entry.id, action: 'move', to: hex.q + ',' + hex.r }
        assert.match(error, /copy one of its options exactly/)
        rejectedHex = true
      }
      return { id: entry.id, action: 'move', to: destination }
    }) }
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(rejectedHex)
  const [contested, advanced] = match.events.filter(event => event.type === 'moves')
  assert.deepEqual(contested.snapshot.armies, [attacker, rival])
  assert.deepEqual(contested.outcomes.map(outcome => outcome.result), ['blocked', 'blocked'])
  assert.deepEqual(advanced.snapshot.armies.filter(unit => unit.at === destination), [{ ...attacker, at: destination }])
  assert.ok(!match.events.some(event => event.type === 'fallback'))
})

test('combined orders allow ship-only support and reject landings at enemy ports', async () => {
  const match = createCampaign(seats, { seed: 'orbital-contract', maxYears: 2 })
  const { board } = match
  const [planet, other] = board.planets
  const home = other.surface.find(at => board.regions[at].metro)
  const [enemyPort, neutralPort] = planet.surface.filter(at => board.regions[at].starport)
  const origin = board.ground[enemyPort].find(at => board.regions[at].planet === planet.id && at !== neutralPort)
  match.openingComplete = true
  match.owners[planet.surface.find(at => board.regions[at].metro && at !== enemyPort && at !== neutralPort)] = 'F1'
  match.owners[home] = 'F1'
  match.owners[enemyPort] = 'F3'
  match.armies = [piece('F1-A1', 'F1', origin), piece('F1-A2', 'F1', home), piece('F3-A1', 'F3', enemyPort)]
  const supportShip = 'F2-S1'
  const rejectedShip = 'F1-S1'
  const initialPorts = Object.values(board.regions).filter(region => region.starport && match.owners[region.id] === 'F1').length
  const briefings = []
  const localDates = []
  let rejectedLanding = false
  const report = id => 'Alpha private report on ' + id
  const briefing = id => 'Alpha private briefing on ' + id
  await playCampaign(match, (seat, view, error) => {
    if (view.planet) {
      assert.ok(!Object.hasOwn(view, 'solarNotebook'))
      if (seat.id === 'F1') assert.equal(view.planetNotebook.briefing, briefing(view.planet.id))
      else assert.ok(!view.planetNotebook.briefing.includes('Alpha private'))
      if (seat.id === 'F2') localDates.push([view.year, view.turn, view.stage, view.planet.id])
    }
    if (view.stage === 'deployment') {
      if (view.year === 2) {
        if (seat.id === 'F1') assert.equal(view.ships.length, initialPorts + 1)
        return { deployments: {} }
      }
      return { deployments: seat.id === 'F1' ? { [rejectedShip]: planet.id }
        : seat.id === 'F2' ? { [supportShip]: planet.id } : {} }
    }
    if (view.stage === 'briefings') {
      assert.ok(!Object.hasOwn(view, 'planetNotebook') && !Object.hasOwn(view, 'regions'))
      if (seat.id === 'F1') {
        briefings.push(view)
        if (view.year === 2) {
          const { planetReports } = view.solarNotebook
          assert.deepEqual(Object.keys(planetReports).sort(), [planet.id, other.id].sort())
          assert.equal(planetReports[planet.id].notes, report(planet.id))
          assert.equal(planetReports[planet.id].year, 1)
        }
        assert.ok(!JSON.stringify(view).includes('Alpha private briefing'))
        return { planetNotes: Object.fromEntries(view.notePlanets.map(site => [site.id, briefing(site.id)])) }
      }
      assert.ok(!JSON.stringify(view).includes('Alpha private'))
      if (seat.id === 'F3') assert.equal(view.year, 1)
      return campaignDemo(seat, view)
    }
    if (view.stage === 'orders') {
      const orders = view.menu.map(({ id }) => view.year === 1 && view.turn === 1 && id === 'F1-A1'
        ? { id, action: 'move', to: enemyPort } : hold(id))
      if (seat.id === 'F1' && view.turn === 1 && view.availableShips?.includes(rejectedShip)) {
        assert.ok(view.landingSites.includes(neutralPort))
        if (!error) return { orders, missions: [{ id: rejectedShip, action: 'land', target: enemyPort }] }
        assert.match(error, /vacant site listed in landingSites/)
        rejectedLanding = true
      }
      const missions = seat.id === 'F2' && view.turn === 1 ? [{ id: supportShip, action: 'support', target: 'F1-A1' }] : []
      return { orders, missions }
    }
    if (view.stage === 'retreats') return { retreats: view.menu.map(({ id }) => ({ id, to: null })) }
    if (view.stage === 'supply') return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    if (view.stage === 'notebook') {
      assert.equal(view.turn, 4)
      return { notes: seat.id === 'F1' ? report(view.planet.id) : 'Review the ports.' }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(rejectedLanding)
  assert.deepEqual(briefings.map(view => view.year), [1, 2])
  assert.deepEqual(localDates, [[1, 1, 'conference', planet.id], [1, 1, 'orders', planet.id],
    [1, 3, 'orders', planet.id], [1, 4, 'notebook', planet.id]])
  assert.equal(match.events.filter(event => event.type === 'decision' && event.stage === 'orders'
    && event.seat === 'F1' && event.turn === 1 && event.year === 1 && event.planet === planet.id).length, 1)
  assert.ok(!match.events.some(event => event.type === 'decision' && event.stage === 'missions'))
  const moves = match.events.filter(event => event.year === 1 && event.type === 'moves')
  assert.deepEqual(moves.map(event => [event.turn, event.season]),
    [[1, 'Transit'], [2, 'Settlement'], [3, 'Transit'], [4, 'Settlement']])
  assert.equal(moves[0].outcomes.find(entry => entry.unit.id === 'F1-A1').result, 'advanced')
  assert.equal(moves[0].outcomes.find(entry => entry.unit.id === 'F3-A1').dislodged, true)
  const secondTransit = match.events.find(event => event.year === 1 && event.turn === 3 && event.type === 'missions')
  assert.deepEqual(secondTransit.ships, [])
  const boundary = match.events.find(event => event.type === 'fleet')
  assert.deepEqual([boundary.snapshot.owners[enemyPort], boundary.snapshot.owners[neutralPort]], ['F1', null])
  assert.equal(boundary.snapshot.fleet.filter(ship => ship.owner === 'F3').length, 0)
  assert.ok(!boundary.snapshot.armies.some(unit => unit.temporary))
  assert.ok(!JSON.stringify(publicCampaign(match)).includes('Alpha private'))
  assert.ok(!match.events.some(event => event.type === 'fallback'))
})

test('a ship can land and provide a temporary army through the year', async () => {
  const match = createCampaign(seats, { seed: 'orbital-landing', planets: 1, customPlanets: ['ganymede'], maxYears: 2, diplomacy: false })
  const { board } = match
  const [planet] = board.planets
  const find = name => planet.surface.find(at => board.regions[at].name === name)
  const home = find('Ice Flats')
  const attackerAt = find('Icy Cliffs')
  const destination = find('Basin Overlook')
  match.openingComplete = true
  match.owners[home] = match.owners[find('Mount Poseiden')] = 'F1'
  match.owners[find('North Beach')] = 'F2'
  match.armies = [piece('F1-A1', 'F1', find("Fisherman's Wharf")), piece('F2-A1', 'F2', attackerAt)]
  let rejectedDuplicate = false
  let returnedToFleet = false
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'deployment') {
      if (view.year === 2 && seat.id === 'F1') {
        returnedToFleet = view.ships.includes('F1-S1')
        return { deployments: {} }
      }
      return { deployments: view.year === 1 && seat.id === 'F1'
        ? Object.fromEntries(view.ships.map(id => [id, planet.id])) : {} }
    }
    if (view.stage === 'orders' && view.year === 1) {
      if (seat.id === 'F1' && view.turn === 1) {
        const orders = view.menu.map(({ id }) => hold(id))
        assert.deepEqual(orders, [hold('F1-A1')])
        assert.ok(view.landingSites.includes(home))
        const land = id => ({ id, action: 'land', target: home })
        if (!error) return { orders, missions: [land('F1-S1'), land('F1-S1')] }
        assert.match(error, /each listed starship at most once/)
        rejectedDuplicate = true
        return { orders, missions: [land('F1-S1')] }
      }
      if (seat.id === 'F1' && view.turn === 2) return { orders: [hold('F1-A1'), { id: 'F1-A2', action: 'move', to: destination }] }
      if (seat.id === 'F1' && view.turn === 3) assert.deepEqual(view.availableShips, ['F1-S2'])
    }
    if (view.stage === 'orders') return { orders: view.menu.map(({ id }) => hold(id)) }
    if (view.stage === 'supply') {
      if (seat.id === 'F1' && view.year === 1 && view.turn === 2) {
        assert.equal(view.budget, 1)
        assert.deepEqual(view.removable, ['F1-A1'])
        return { build: [home], remove: [] }
      }
      return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  assert.ok(rejectedDuplicate && returnedToFleet)
  const firstMove = match.events.find(event => event.type === 'moves')
  const landing = firstMove.snapshot.armies.find(unit => unit.id === 'F1-A2')
  assert.equal(landing.at, home)
  assert.equal(landing.temporary, true)
  const finalSettlement = match.events.find(event => event.type === 'settlement' && event.year === 1 && event.turn === 4)
  assert.ok(finalSettlement.snapshot.armies.some(unit => unit.id === landing.id && unit.at === destination))
  const expired = match.events.find(event => event.type === 'landingsExpired')
  assert.equal(expired.year, 1)
  assert.equal(expired.turn, 4)
  assert.deepEqual(expired.units.map(unit => unit.id), [landing.id])
  assert.equal(expired.snapshot.owners[destination], 'F1')
  assert.deepEqual(expired.snapshot.armies.filter(unit => unit.owner === 'F1').map(unit => unit.id), ['F1-A1', 'F1-A3'])
})

test('starports let ship-only factions land and competing landings bounce even for friendly ships', async () => {
  const match = createCampaign(seats, { planets: 1, customPlanets: ['ganymede'], maxYears: 2, diplomacy: false })
  const [planet] = match.board.planets
  const [neutral, friendly] = planet.surface.filter(at => match.board.regions[at].starport)
  const neutralMetro = planet.surface.find(at => match.board.regions[at].metro)
  match.openingComplete = true
  match.owners[friendly] = 'F2'
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') {
      assert.deepEqual(view.planets[0].neutralLandingSites.map(site => site.id), view.year === 1 ? [neutral] : [])
      if (view.year === 2) {
        if (seat.id === 'F1') assert.equal(view.ships.length, 1)
        return { deployments: {} }
      }
      return { deployments: Object.fromEntries(view.ships.map(id => [id, planet.id])) }
    }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    const orders = view.menu.map(({ id }) => hold(id))
    if (!view.availableShips?.length) return { orders }
    const target = seat.id === 'F2' ? friendly : neutral
    assert.ok(view.landingSites.includes(target))
    assert.ok(!view.landingSites.includes(neutralMetro))
    if (seat.id !== 'F2') assert.ok(!view.landingSites.includes(friendly))
    const landingShips = view.turn === 1 ? view.availableShips
      : seat.id !== 'F3' ? view.availableShips.slice(0, 1) : []
    return { orders, missions: landingShips.map(id => ({ id, action: 'land', target })) }
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const [first, second] = match.events.filter(event => event.type === 'missions' && event.year === 1)
  assert.deepEqual(first.bouncedLandings, [
    { ship: 'F1-S1', at: neutral }, { ship: 'F2-S1', at: friendly }, { ship: 'F2-S2', at: friendly },
    { ship: 'F3-S1', at: neutral },
  ])
  assert.deepEqual(first.landings, [])
  assert.equal(second.landings[0].unit.at, neutral)
  assert.equal(second.landings[1].unit.at, friendly)
  assert.equal(second.snapshot.owners[neutral], null)
  assert.equal(match.owners[neutral], 'F1')
  assert.deepEqual(match.armies, [])
})

test('a landing ties an unsupported advance and loses to a supported advance', async () => {
  const match = createCampaign(seats, { planets: 1, customPlanets: ['ganymede'], maxYears: 1, diplomacy: false })
  const [planet] = match.board.planets
  const find = name => planet.surface.find(at => match.board.regions[at].name === name)
  const target = find('Ice Flats')
  const attacker = piece('F2-A1', 'F2', find('Icy Cliffs'))
  match.openingComplete = true
  match.owners[target] = 'F1'
  match.owners[find('North Beach')] = 'F2'
  match.armies = [piece('F1-A1', 'F1', find("Fisherman's Wharf")), attacker]

  await playCampaign(match, (seat, view) => {
    if (view.stage === 'deployment') {
      return { deployments: seat.id === 'F3' ? {} : { [view.ships[0]]: planet.id } }
    }
    if (view.stage === 'supply') return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    const orders = view.menu.map(({ id }) => hold(id))
    if (view.season !== 'Transit') return { orders }
    if (seat.id === 'F1') {
      assert.ok(view.landingSites.includes(target))
      return { orders, missions: [{ id: 'F1-S1', action: 'land', target }] }
    }
    const missions = view.turn === 3 ? [{ id: 'F2-S1', action: 'support', target: attacker.id }] : []
    return { orders: [{ id: attacker.id, action: 'move', to: target }], missions }
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const [tie, supported] = match.events.filter(event => event.type === 'moves' && event.season === 'Transit')
  assert.equal(tie.outcomes.find(entry => entry.unit.id === attacker.id).result, 'blocked')
  assert.ok(!tie.snapshot.armies.some(unit => unit.at === target))
  assert.equal(supported.outcomes.find(entry => entry.unit.id === attacker.id).result, 'advanced')
  assert.deepEqual(supported.snapshot.armies.filter(unit => unit.at === target), [{ ...attacker, at: target }])
  for (const event of match.events.filter(event => event.type === 'missions')) {
    assert.deepEqual(event.bouncedLandings, [{ ship: 'F1-S1', at: target }])
    assert.deepEqual(event.landings, [])
    assert.ok(!event.snapshot.fleet.find(ship => ship.id === 'F1-S1').landed)
  }
})

test('gateway moves resolve across planets and securing two planets ends the campaign', async () => {
  const match = createCampaign(seats, { seed: 'lock-worlds', maxYears: 5, diplomacy: false })
  const { board } = match
  match.openingComplete = true
  const [send, receive] = board.gateways[0]
  const first = board.planets.find(planet => planet.id === board.regions[send].planet)
  const second = board.planets.find(planet => planet.id === board.regions[receive].planet)
  const lastCenter = second.surface.find(at => board.regions[at].metro)
  const intermediate = board.ground[lastCenter].find(at => at !== receive && board.regions[at].planet === second.id)
  for (const planet of [first, second]) {
    for (const at of planet.surface.filter(at => board.regions[at].metro)) match.owners[at] = at === lastCenter ? null : 'F1'
  }
  match.armies = [piece('F2-A1', 'F2', send), piece('F1-A1', 'F1', intermediate)]
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'deployment' && view.year === 2 && seat.id === 'F1') {
      assert.equal(view.planets.find(planet => planet.id === first.id).wonBy, 'F1')
      assert.ok(!view.eligiblePlanets.includes(first.id))
      return { deployments: error ? {} : { [view.ships[0]]: first.id } }
    }
    if (view.stage === 'deployment') return { deployments: {} }
    if (view.stage === 'orders') {
      const orders = view.menu.map(({ id, at, options }) => {
        if (view.year === 1 && view.turn === 1 && id === 'F2-A1') {
          assert.ok(options.some(option => option.to === receive && option.action === 'move'))
          return { id, action: 'move', to: receive }
        }
        if (view.year === 2 && at === receive) assert.ok(!options.some(option => option.to === send))
        if (view.year === 2 && id === 'F1-A1' && at !== lastCenter) return { id, action: 'move', to: lastCenter }
        return hold(id)
      })
      return { orders }
    }
    if (view.stage === 'supply') return {
      build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)),
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.equal(match.year, 2)
  assert.deepEqual(match.winners, ['F1'])
  assert.equal(match.won[first.id], 'F1')
  assert.equal(match.won[second.id], 'F1')
  assert.ok(first.surface.every(at => match.owners[at] === 'F1'))
  assert.ok(!match.events.some(event => event.type === 'fallback'))
  const transit = match.events.find(event => event.type === 'moves')
  assert.equal(transit.outcomes.find(entry => entry.unit.id === 'F2-A1').result, 'advanced')
})

test('planetary model prompts separate Admiral orders from Emperor briefings', () => {
  const view = { stage: 'orders', planet: { name: 'Varda' }, menu: [{ id: 'F1-A1', options: [{ action: 'hold' }] }] }
  const [system, observation] = campaignMessages(view, undefined, true, true)
  assert.match(system.content, /You are the Admiral/)
  assert.match(system.content, /private planetNotebook, read intelReport/)
  assert.doesNotMatch(system.content, /ordinary regions without a metropolis or starport/i)
  const data = JSON.parse(observation.content)
  assert.equal(data.menu[0].options[0].choice, 0)
  assert.match(data.instructions, /choice number/)
  assert.ok(!data.instructions.includes('"notes"'))
  const [strategic, strategy] = campaignMessages({ stage: 'briefings' }, undefined, true, true)
  assert.match(strategic.content, /You are the Emperor/)
  assert.match(strategic.content, /private solarNotebook, read intelReport/)
  assert.match(strategic.content, /foothold on a world where you own no territory/)
  const briefing = JSON.parse(strategy.content).instructions
  assert.match(briefing, /each ID in notePlanets/)
  assert.match(briefing, /Give your own Admirals concrete local priorities/)
  assert.match(briefing, /behaved across the solar system, year-long non-aggression pacts, and responses to requests/)
  const [diplomat, diplomacy] = campaignMessages({ stage: 'imperialConference' }, undefined, true, true)
  assert.equal(diplomat.content, strategic.content)
  const conference = JSON.parse(diplomacy.content).instructions
  assert.match(conference, /Negotiate with rival Emperors/)
  assert.match(conference, /Every rival sees a broadcast/)
  assert.match(conference, /You may deliberately bluff/)
  assert.doesNotMatch(conference, /Give your own Admirals|planetNotes/)
})

test('notebook intel tracks live fleet, holdings and combat without retaining old alerts', async () => {
  const match = createCampaign(seats, { seed: 'notebook-intel', planets: 3, customPlanets: ['ganymede'], gateways: 0,
    maxYears: 1, diplomacy: false, factionNames: ['Azure League', 'Red Compact', 'Third Chair'] })
  const { board } = match
  const front = board.planets.find(planet => planet.customId === 'ganymede')
  const captured = board.planets.find(planet => planet !== front)
  const find = name => front.surface.find(at => board.regions[at].name === name)
  const neutralMetro = find('Icy Cliffs')
  const lastMetro = find('Basin Highlands')
  const landingPort = find('Mount Poseiden')
  const approach = find('East Tidal Basin')
  const withdrawal = find('West Tidal Basin')
  const owned = ['Ice Flats', "Fisherman's Wharf", 'North Beach'].map(find)
  match.openingComplete = true
  match.regionChanges = { [approach]: { terrain: 'land' }, [withdrawal]: { terrain: 'land' } }
  match.won[captured.id] = 'F2'
  for (const at of captured.surface) if (board.regions[at].terrain === 'land') match.owners[at] = 'F2'
  for (const at of [...owned, landingPort, find('Mount Neptune')]) match.owners[at] = 'F1'
  match.owners[lastMetro] = 'F2'
  match.armies = [...owned.map((at, index) => piece(`F1-A${index + 1}`, 'F1', at)), piece('F2-A1', 'F2', lastMetro)]

  const emperor = new Map()
  const admiral = new Map()
  await playCampaign(match, (seat, view) => {
    if (view.stage === 'imperialConference') emperor.set(seat.id, view.solarNotebook.intelReport)
    if (view.stage === 'deployment') return { deployments: seat.id === 'F1' ? { 'F1-S1': front.id } : {} }
    if (view.stage === 'supply') return { build: [], remove: view.removable.slice(0, Math.max(0, -view.budget)) }
    if (view.planet?.id === front.id && ['orders', 'notebook'].includes(view.stage)) {
      admiral.set(`${seat.id}:${view.stage}:${view.turn}`, view.planetNotebook.intelReport)
    }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    const moves = seat.id === 'F1' ? {
      1: { 'F1-A1': neutralMetro }, 3: { 'F1-A2': approach }, 4: { 'F1-A2': lastMetro },
    } : { 4: { 'F2-A1': withdrawal } }
    const orders = view.menu.map(({ id }) => {
      const to = moves[view.turn]?.[id]
      return to ? { id, action: 'move', to } : hold(id)
    })
    const missions = seat.id === 'F1' && view.turn === 1 ? [{ id: 'F1-S1', action: 'land', target: landingPort }] : []
    return { orders, missions }
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.deepEqual(match.events.filter(event => event.type === 'fallback'), [])

  const azure = emperor.get('F1')
  assert.deepEqual(azure.standings.find(({ id }) => id === 'F1'), {
    id: 'F1', name: 'Azure League', planetsCaptured: 0, starships: 3, planetsWithInfluence: 1,
  })
  assert.equal(azure.alerts.length, 2)
  assert.ok(azure.alerts.some(alert => alert.includes('Red Compact has captured 1 planet')))
  assert.ok(azure.alerts.some(alert => alert.includes('reduced to one planet')))
  assert.deepEqual(emperor.get('F2').alerts, ['Fleet strength advantage. Consider using it as leverage.'])

  const start = admiral.get('F1:orders:1')
  assert.deepEqual(start.metropolises, { total: 5, owned: 3, neutral: 1 })
  assert.deepEqual(start.combatStrength, { ownArmies: 3, ownStarships: 1, own: 4, total: 5, percent: 80 })
  assert.ok(start.alerts.some(alert => alert.startsWith('Metropolis advantage')))
  assert.ok(start.alerts.some(alert => alert.includes('greater than all other factions combined')))
  assert.deepEqual(admiral.get('F1:orders:2').combatStrength, { ownArmies: 4, ownStarships: 0, own: 4, total: 5, percent: 80 })
  assert.ok(admiral.get('F2:orders:1').alerts.some(alert => alert.includes('weak hold')))
  assert.ok(admiral.get('F2:orders:1').alerts.some(alert => alert.includes('combat strength is low')))
  const afterClaim = admiral.get('F1:orders:3')
  assert.deepEqual(afterClaim.metropolises, { total: 5, owned: 4, neutral: 0 })
  assert.ok(afterClaim.alerts.some(alert => alert.endsWith('Taking it wins this planet!')))
  const secured = admiral.get('F1:notebook:4')
  assert.deepEqual(secured.metropolises, { total: 5, owned: 5, neutral: 0 })
  assert.ok(!Object.hasOwn(secured, 'alerts'))
  assert.ok(!JSON.stringify(publicCampaign(match)).includes('intelReport'))
})

test('imperial fallback logs explain invalid replies without recording private text', async () => {
  const match = createCampaign(seats, { seed: 'imperial-fallbacks', planets: 1, customPlanets: ['ganymede'], maxYears: 1 })
  const invalidBriefing = 'Private guidance under an invalid planet key.'
  let usedStandardBriefing = false
  await playCampaign(match, (seat, view, error) => {
    if (seat.id === 'F1' && view.stage === 'imperialConference' && view.round === 1) {
      if (error) assert.equal(error, 'Return one valid JSON object.')
      return null
    }
    if (seat.id === 'F2' && view.stage === 'briefings') {
      if (error) assert.match(error, /exactly these planet IDs.*P1/)
      return { planetNotes: { Ganymede: invalidBriefing } }
    }
    if (seat.id === 'F2' && view.stage === 'orders') {
      usedStandardBriefing ||= view.planetNotebook.briefing.includes('Assigned ships can land at vacant neutral starports')
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  const failures = match.events.filter(event => event.type === 'fallback').map(({ seat, phase, reason }) => ({ seat, phase, reason }))
  assert.deepEqual(failures, [
    { seat: 'F1', phase: 'Imperial deliberations', reason: 'Return one valid JSON object.' },
    { seat: 'F2', phase: 'Admiral briefings', reason: 'Use exactly these planet IDs as keys in planetNotes. P1.' },
  ])
  assert.ok(usedStandardBriefing)
  assert.ok(!JSON.stringify(publicCampaign(match)).includes(invalidBriefing))
})

test('orbital support can strengthen a ground defense against a supported attack', () => {
  const board = { ground: { origin: ['target'], target: ['origin', 'ally'], ally: ['target'] } }
  const units = [piece('attacker', 'F1', 'origin'), piece('supporter', 'F1', 'ally'), piece('defender', 'F2', 'target')]
  const orders = {
    attacker: { action: 'move', to: 'target' }, supporter: { action: 'support', unit: 'attacker', to: 'target' },
    defender: { action: 'hold' },
  }
  assert.equal(resolveMoves(board, units, orders).retreats[0].unit.id, 'defender')
  const supported = resolveMoves(board, units, orders, new Map([['defender', 1]]))
  assert.deepEqual(supported.retreats, [])
  assert.equal(supported.units.find(unit => unit.id === 'defender').at, 'target')
})

test('a configured small-model adapter can play an entire planetary year using numbered legal choices', async t => {
  const endpoint = 'https://campaign-test.invalid/v1/chat/completions'
  const stages = new Set()
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, endpoint)
    const body = JSON.parse(request.body)
    const view = JSON.parse(body.messages[1].content)
    stages.add(view.stage)
    assert.ok((view.planet ? view.planetNotebook : view.solarNotebook).intelReport)
    let reply
    if (view.stage === 'orders') {
      const schema = body.response_format.json_schema.schema
      assert.deepEqual(schema.required, view.availableShips ? ['orders', 'missions'] : ['orders'])
      reply = { orders: Object.fromEntries(view.menu.map(unit => [unit.id, unit.options[0].choice])) }
      if (view.availableShips) {
        assert.equal(schema.properties.missions.maxItems, view.availableShips.length)
        assert.match(view.instructions, /landingSites/)
        reply.missions = campaignDemo(view.seat, view).missions
      }
    } else if (view.stage === 'imperialConference' || view.stage === 'conference') {
      assert.deepEqual(body.response_format.json_schema.schema.properties.to.enum, [null, 'all', ...view.recipients])
      reply = campaignDemo(view.seat, view)
    } else if (view.stage === 'briefings') {
      const schema = body.response_format.json_schema.schema.properties
      assert.deepEqual(schema.planetNotes.required, view.notePlanets.map(planet => planet.id))
      reply = campaignDemo(view.seat, view)
    } else if (view.stage === 'deployment') {
      const schema = body.response_format.json_schema.schema.properties
      assert.deepEqual(Object.keys(schema.deployments.properties), view.ships)
      reply = campaignDemo(view.seat, view)
    } else {
      reply = campaignDemo(view.seat, view)
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] })
  })
  const folder = await mkdtemp(join(tmpdir(), 'stellar-diplomacy-test-'))
  const file = join(folder, 'players.json')
  try {
    await writeFile(file, JSON.stringify({
      defaults: { endpoint, model: 'fixture', jsonMode: 'schema', cachePrompt: true },
      seats: seats.map(seat => ({ name: seat.player })),
    }))
    const players = await loadPlayers(file)
    const match = createCampaign(players.seats, { seed: 'adapter-campaign', maxYears: 1 })
    await playCampaign(match, players.decide)
    assert.equal(match.status, 'finished', match.events.at(-1)?.message)
    assert.ok(!match.events.some(event => event.type === 'fallback'))
    for (const stage of ['decree', 'preferences', 'claim', 'imperialConference', 'deployment', 'briefings', 'orders', 'notebook']) {
      assert.ok(stages.has(stage), stage)
    }
    assert.ok(!stages.has('missions'))
  } finally {
    await unlink(file)
    await rmdir(folder)
  }
})

test('depot training stays local and an imperial exchange produces one year of flagship landings', async () => {
  const match = createCampaign(seats, { seed: 'flagship-trial', gameType: 'solar', planets: 2, gateways: 0,
    obstaclePercent: 0, maxYears: 3, diplomacy: false })
  const [front, home] = match.board.planets
  const regions = match.board.regions
  const cities = front.surface.filter(at => regions[at].metro)
  const [first, second, guardedPort] = cities
  const [ownPort, secondPort, enemyPort, depot, secondDepot] = front.surface.filter(at => !regions[at].metro)
  const rear = home.surface.find(at => regions[at].metro)
  for (const region of Object.values(regions)) {
    delete region.weaponDepot
    delete region.starport
  }
  for (const at of [ownPort, secondPort, enemyPort, guardedPort]) regions[at].starport = true
  for (const at of [depot, secondDepot]) regions[at].weaponDepot = true
  Object.assign(match.owners, {
    [first]: 'F1', [second]: 'F1', [rear]: 'F1', [ownPort]: 'F1', [secondPort]: 'F1',
    [depot]: 'F1', [secondDepot]: 'F1', [guardedPort]: 'F2', [enemyPort]: 'F2',
  })
  match.openingComplete = true
  let conflictRejected = false
  let budgetRejected = false
  let regularRejected = false
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'sanction' && seat.id === 'F2') return { sanction: null, trade: 'F1' }
    if (view.stage === 'sanction' && view.year === 2 && seat.id === 'F1') {
      assert.equal(view.fleetSlots, 2)
      if (!error) return { sanction: { target: 'F2', planet: front.id }, flagship: true }
      assert.match(error, /only one imperial order/)
      conflictRejected = true
      return { sanction: null, flagship: true }
    }
    if (view.stage === 'sanction' && view.year === 2 && seat.id === 'F3') {
      assert.equal(view.fleetSlots, 0)
      if (!error) return { flagship: true }
      assert.match(error, /requires two starships/)
      budgetRejected = true
    }
    if (view.stage === 'deployment') {
      if (view.year === 2 && seat.id === 'F1') {
        assert.equal(view.ships.length, 2)
        assert.equal(view.flagships.length, 1)
        assert.ok(view.planets[0].flagshipPorts.some(({ id, owner }) => id === enemyPort && owner === 'F2'))
        return { deployments: Object.fromEntries(view.ships.map(id => [id, front.id])) }
      }
      if (view.year === 3 && seat.id === 'F1') {
        assert.equal(view.flagships, undefined)
        assert.equal(view.ships.length, 4)
      }
      return { deployments: {} }
    }
    if (view.stage === 'orders') {
      const orders = view.menu.map(({ id }) => hold(id))
      if (view.year !== 2 || view.turn !== 1 || view.planet.id !== front.id || seat.id !== 'F1') return { orders }
      const [flagship] = view.flagships
      const regular = view.availableShips.find(id => id !== flagship)
      assert.ok(!view.landingSites.includes(enemyPort))
      assert.ok(view.flagshipLandingSites.includes(enemyPort))
      assert.ok(!view.flagshipLandingSites.includes(guardedPort))
      assert.equal(view.armies.filter(unit => unit.owner === 'F1' && unit.elite).length, 2)
      const options = campaignSchema(view).properties.missions.items.anyOf
      assert.ok(options.some(option => option.properties.id.enum.includes(flagship) && option.properties.target.enum.includes(enemyPort)))
      assert.ok(!options.some(option => option.properties.id.enum.includes(regular) && option.properties.target.enum.includes(enemyPort)))
      if (!error) return { orders, missions: [{ id: regular, action: 'land', target: enemyPort }] }
      assert.match(error, /vacant site/)
      regularRejected = true
      return { orders, missions: [{ id: flagship, action: 'land', target: enemyPort }] }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(conflictRejected && budgetRejected && regularRejected)
  const commission = match.events.find(event => event.type === 'flagshipOrders')
  assert.deepEqual(commission.factions, ['F1'])
  assert.equal(commission.forYear, 2)
  const training = match.events.filter(event => event.type === 'eliteTraining')
  assert.equal(training.length, 3)
  assert.ok(training.every(event =>
    event.units.length === 2 && event.units.every(unit => regions[unit.at].planet === front.id)))
  const { unit } = match.events.find(event => event.type === 'missions' && event.year === 2 && event.turn === 1).landings[0]
  assert.equal(unit.at, enemyPort)
  assert.ok(unit.elite && unit.temporary)
  assert.equal(match.owners[enemyPort], 'F1')
  assert.ok(match.events.find(event => event.type === 'landingsExpired' && event.year === 2).units.some(army => army.id === unit.id))
  assert.ok(match.armies.every(army => !army.elite && !army.temporary))
})

test('a flagship ignores sanctions and supports a regular army at 1.5 strength', async () => {
  const match = createCampaign(seats, { seed: 'fleet-support-strength', gameType: 'solar', planets: 2, gateways: 0,
    obstaclePercent: 0, maxYears: 2, diplomacy: false })
  const [front, rear] = match.board.planets
  const [from, target, backup] = front.surface
  const { regions, ground } = match.board
  for (const at of [from, target, backup]) {
    regions[at].metro = true
    delete regions[at].stronghold
  }
  regions[from].starport = true
  const rearPort = rear.surface.find(at => regions[at].starport && !regions[at].metro)
  assert.ok(rearPort)
  match.owners[rearPort] = 'F1'
  regions[rearPort].starportCount = 2
  Object.assign(ground, { [from]: [target], [target]: [from, backup], [backup]: [target] })
  Object.assign(match.owners, { [from]: 'F1', [target]: 'F2', [backup]: 'F2' })
  match.openingComplete = true

  let rejectedRegularShip = false
  await playCampaign(match, (seat, view, error) => {
    if (view.stage === 'sanction' && seat.id === 'F1') return { sanction: null, flagship: true }
    if (view.stage === 'sanction') return { sanction: { target: 'F1', planet: seat.id === 'F2' ? front.id : rear.id } }
    if (view.stage === 'deployment') {
      if (view.year === 2 && seat.id === 'F1') {
        const [flagship] = view.flagships
        const regular = view.ships.find(id => id !== flagship)
        assert.deepEqual(view.eligiblePlanets, [])
        assert.deepEqual(view.flagshipPlanets, [front.id, rear.id])
        const options = campaignSchema(view).properties.deployments.properties
        assert.deepEqual(options[regular].enum, [null])
        assert.deepEqual(options[flagship].enum, [null, front.id, rear.id])
        assert.equal(campaignDemo(seat, view).deployments[regular], null)
        assert.equal(campaignDemo(seat, view).deployments[flagship], front.id)
        if (!error) return { deployments: { [flagship]: front.id, [regular]: front.id } }
        assert.match(error, /eligible for that ship/)
        rejectedRegularShip = true
        return { deployments: { [flagship]: front.id } }
      }
      return { deployments: {} }
    }
    if (view.stage !== 'orders') return campaignDemo(seat, view)
    const orders = view.menu.map(({ id }) => hold(id))
    if (view.year !== 2 || view.turn !== 1 || view.planet.id !== front.id) return { orders }
    if (seat.id === 'F1') {
      const [{ id }] = view.menu
      assert.equal(view.planetNotebook.intelReport.combatStrength.own, 2.5)
      return { orders: [{ id, action: 'move', to: target }],
        missions: [{ id: view.flagships[0], action: 'support', target: id }] }
    }
    if (seat.id === 'F2') {
      const defender = view.menu.find(unit => unit.at === target)
      const supporter = view.menu.find(unit => unit.at === backup)
      return { orders: [hold(defender.id), { id: supporter.id, action: 'support', unit: defender.id, to: target }] }
    }
    return { orders }
  })
  assert.equal(match.status, 'finished', match.events.at(-1)?.message)
  assert.ok(rejectedRegularShip)
  const { ships } = match.events.find(event => event.type === 'deployments' && event.year === 2)
  assert.ok(ships.some(ship => ship.owner === 'F1' && ship.flagship && ship.planet === front.id))
  assert.ok(ships.some(ship => ship.owner === 'F1' && !ship.flagship && ship.planet === null))
  const turn = match.events.find(event => event.type === 'moves' && event.year === 2 && event.turn === 1)
  assert.equal(turn.outcomes.find(({ unit }) => unit.at === from).result, 'advanced')
  assert.equal(turn.outcomes.find(({ unit }) => unit.at === target).dislodged, true)
})
