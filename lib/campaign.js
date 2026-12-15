import { createHash } from 'node:crypto'
import { clockBoard, clockNote } from '../public/clockwork.js'
import { integer, lockOrders, readNotes, readText, renameSeats, startingSlots } from './game.js'
import { generateCampaignBoard } from './planetary-board.js'
import { campaignDemo, landingSitesFor } from './campaign-players.js'
import { moveOptions, resolveMoves, resolveRetreats, unitPower } from './rules.js'

const hold = { action: 'hold' }
const noChanges = { build: [], remove: [] }
const turnsPerYear = 4
const countBy = (items, predicate) => items.filter(predicate).length
const terrainAt = (match, at) => match.regionChanges?.[at]?.terrain ?? match.board.regions[at].terrain
const spiceAt = (match, at) => match.regionChanges?.[at]?.spiceStarports ?? 0
const permanentPorts = region => region.starportCount ?? Number(!!region.starport)
const isNativeHub = region => region.special?.type === 'nativeHub'
const portCount = (match, at) => permanentPorts(match.board.regions[at]) + spiceAt(match, at)
const controlledPorts = (match, id) => Object.keys(match.owners).reduce((sum, at) =>
  sum + (match.owners[at] === id ? portCount(match, at) : 0), 0)
const ruleText = {
  spice: 'Each year one marked desert gains two spice starports. After Turn 4, sandworms strike two distinct marked deserts, destroying their armies and spice starports and neutralizing the regions. Spice starports persist until destroyed.',
  ford: 'Every two completed years, marked Ocean Fords flip between open land and impassable water. A closing ford loses its armies and becomes neutral. Year-start supply replaces lost armies at vacant controlled metropolises within the local supply limit.',
  tidalBasin: 'The marked tidal basins open and flood together at the start of each year after Year 1. Flooding removes armies in the basins and returns control to neutral. Year-start supply replaces lost armies at vacant controlled metropolises within the local supply limit.',
  throne: 'Hold The Great Throne continuously with an army for four full turns to secure the planet at Settlement. The turn an army arrives starts the clock. Vacating the Throne or losing it resets the hold. Opening claims and starship landings cannot use the Throne. Orbital support cannot defend the Throne or strengthen attacks into it.',
  nativeHub: 'The native Defense Droids take ground actions and have one army slot per controlled Automated Defense Hub. Metropolises and starports grant them no supply. They have no fleet, do not negotiate, and cannot secure the planet. Players secure this world by controlling the metropolises outside its Hub regions.',
  darkness: 'Permanent Darkness hides enemy army positions and movements across the entire planet. Region ownership is public. Enemy armies can block movements, landings and retreats even when a destination is listed. A failed retreat disbands the army. Use visible armies and the listed order menus when planning support.',
  spores: 'After Turn 2, surviving armies at The Great Shroom or giving effective ground support there change allegiance. Orbital ships supporting an army there or its Transit attack into the Shroom can also switch. Each affected unit joins a randomly chosen different faction with armies or ships here. Temporary owners issue orders and can claim territory at Turn 4 Settlement. Surviving units then return to their original factions before supply adjustments.',
}

function planetStartingSlots(planet, board) {
  return planet.maxStartingFactions ?? startingSlots(countBy(planet.surface, at => board.regions[at].metro))
}

export function createCampaign(seats, options = {}, imports) {
  integer(seats.length, 'Factions', 2, 6)
  const gameType = options.gameType ?? 'solar'
  const conflict = options.conflict ?? 'agentic'
  if (!['planet', 'solar'].includes(gameType)) throw new Error('Choose 1 Planet or Solar System Conflict.')
  if (!['agentic', 'human', 'emperor'].includes(conflict)) throw new Error('Choose a conflict mode.')
  if (gameType === 'planet' && conflict === 'emperor') throw new Error('Emperor mode requires Solar System Conflict.')
  if (options.gameType === 'solar' && (options.planets ?? seats.length) < 2) throw new Error('Solar System Conflict needs at least two planets.')
  if (gameType === 'planet') options = { ...options, planets: 1, gateways: 0 }
  const { board, owners } = generateCampaignBoard(seats, options, imports)
  const openings = board.planets.reduce((sum, planet) => sum + planetStartingSlots(planet, board), 0)
  if (openings < seats.length) {
    throw new Error('The selected planets have ' + openings + ' starting slots for ' + seats.length
      + ' factions. Choose a larger map, more planets, or fewer factions.')
  }
  const armies = board.planets.flatMap(({ natives }) => (natives?.hubs ?? []).map((at, index) => {
    owners[at] = natives.id
    return { id: natives.id + '-A' + (index + 1), owner: natives.id, at, type: 'army' }
  }))
  const match = {
    gameType, conflict, board, seats: renameSeats(seats, options.factionNames ?? []),
    planetsToWin: gameType === 'planet' ? 1 : integer(options.planetsToWin ?? Math.min(2, board.planets.length), 'Planets required for victory', 1, board.planets.length),
    maxYears: integer(options.maxYears ?? 8, 'Year limit', 1, 50), diplomacy: options.diplomacy ?? true,
    year: 1, turn: 0, phase: 'Setup', status: 'running', openingComplete: false,
    armies, owners, fleet: [], won: {}, winners: [], regionChanges: {}, throneHolds: {}, events: [],
  }
  if (typeof match.diplomacy !== 'boolean') throw new Error('Diplomacy must be on or off.')
  return match
}

export function publicCampaign(match, after = 0) {
  return { ...match, events: match.events.slice(after) }
}

function replenishFleet(match, serials, { opening = false, trades = [], commissions = [], salvageAwards = [] } = {}) {
  match.fleet = match.seats.flatMap(({ id }) => {
    const bonus = opening || match.gameType === 'planet' ? 1 : countBy(trades, trade => trade.target === id)
    const capacity = controlledPorts(match, id) + bonus
    const flagship = commissions.includes(id)
    const limit = capacity - (flagship ? 2 : 0)
    const retained = match.fleet.filter(ship => ship.owner === id && !ship.flagship).slice(0, limit)
      .map(ship => ({ id: ship.id, owner: id, planet: null }))
    function build() {
      const serial = (serials.get(id) ?? 0) + 1
      serials.set(id, serial)
      return { id: id + '-S' + serial, owner: id, planet: null }
    }
    while (retained.length < limit) retained.push(build())
    if (flagship) retained.push({ ...build(), flagship: true })
    for (const { owner } of salvageAwards) {
      if (owner === id) retained.push({ ...build(), flagship: true, salvage: true })
    }
    return retained
  })
}

export async function playCampaign(match, decide, { signal, onEvent, human } = {}) {
  const { seats } = match
  let board = match.board
  const single = match.gameType === 'planet'
  const humanAdmirals = !!human && match.conflict === 'human'
  const reportsEnabled = !single && !human
  match.throneHolds ??= {}
  const fleetSerials = new Map(seats.map(({ id }) => [id, Math.max(0, ...match.fleet.filter(ship => ship.owner === id)
    .map(ship => Number(ship.id.split('-S')[1]) || 0))]))
  const armyOwners = [...seats, ...board.planets.flatMap(planet => planet.natives ? [planet.natives] : [])]
  const armySerials = new Map(armyOwners.map(({ id }) => [
    id, Math.max(0, ...match.armies.filter(unit => unit.owner === id).map(unit => Number(unit.id.split('-A')[1]) || 0)),
  ]))
  const planetNotebooks = new Map(seats.map(seat => [seat.id, new Map()]))
  const solarNotebooks = new Map(seats.map(seat => [seat.id, new Map()]))
  const floodRebuilds = new Map()
  const seatById = new Map(seats.map(seat => [seat.id, seat]))
  const planetById = new Map(board.planets.map(planet => [planet.id, planet]))
  const planetAt = at => board.regions[at].planet
  const ruleAt = at => board.regions[at].special?.type
  const darkWorlds = new Set(board.planets.filter(planet => planet.effects?.some(effect => effect.type === 'darkness'))
    .map(planet => planet.id))
  const blockedOrbitalBodies = new Map(board.planets.map(planet => [planet.id,
    new Set((planet.effects ?? []).filter(effect => effect.type === 'noOrbitalOperations').map(effect => effect.bodyId)),
  ]))
  function blocksOrbitalAt(at) {
    const region = board.regions[at]
    return region.special?.type === 'throne' || blockedOrbitalBodies.get(region.planet).has(region.bodyId)
  }
  const darkAt = at => !!at && darkWorlds.has(planetAt(at))
  const canSeeArmy = (id, unit, to) => unit.owner === id || (!darkAt(unit.at) && !darkAt(to))
  const worldsWithRules = new Map(board.planets.map(planet => [planet.id, {
    spice: planet.surface.filter(at => ruleAt(at) === 'spice'),
    fords: planet.surface.filter(at => ruleAt(at) === 'ford'),
    tidalBasins: planet.surface.filter(at => ruleAt(at) === 'tidalBasin'),
    throne: planet.surface.find(at => ruleAt(at) === 'throne'),
    spores: planet.surface.filter(at => ruleAt(at) === 'spores'),
    salvage: planet.effects?.find(effect => effect.type === 'flagshipSalvage'),
  }]))
  function planetRules(planet) {
    const effects = planet.effects ?? []
    const types = new Set([...planet.surface.map(ruleAt), ...effects.map(effect => effect.type)].filter(type => ruleText[type]))
    return [
      ...[...types].map(type => single && type === 'throne'
        ? 'The Throne counts as a metropolis toward majority victory. Opening claims and starship landings cannot use it, and orbital support cannot defend it or strengthen attacks into it.' : ruleText[type]),
      ...effects.filter(effect => ['noOrbitalOperations', 'flagshipSalvage'].includes(effect.type)).map(effect => effect.note),
      ...effects.filter(effect => effect.type === 'clockHand').map(hand => hand.label + ': ' + clockNote(board, hand)),
    ]
  }
  const victoryMetros = planet => planet.surface.filter(at => board.regions[at].metro && !isNativeHub(board.regions[at]))
  const majority = metros => Math.floor(metros.length / 2) + 1
  let season = null

  function newArmy(owner, at, { temporary = false, elite = false } = {}) {
    const serial = (armySerials.get(owner) ?? 0) + 1
    armySerials.set(owner, serial)
    return { id: owner + '-A' + serial, owner, at, type: 'army', ...(temporary ? { temporary: true } : {}), ...(elite ? { elite: true } : {}) }
  }

  function emit(type, detail = {}, snapshot = false) {
    const event = { seq: match.events.length + 1, year: match.year, turn: match.turn, season, type, ...detail }
    if (snapshot) event.snapshot = {
      armies: match.armies, owners: match.owners, fleet: match.fleet, won: match.won, regionChanges: match.regionChanges,
      throneHolds: match.throneHolds,
    }
    match.events.push(event)
    onEvent?.(event)
  }

  function phase(name) {
    match.phase = name
    emit('phase', { name })
  }

  function canLand(at, faction, occupied, flagship = false) {
    const owner = match.owners[at] ?? null
    if (occupied.has(at) || terrainAt(match, at) !== 'land' || blocksOrbitalAt(at)) return false
    return (faction !== null && owner === faction && board.regions[at].metro)
      || ((flagship || owner === null || owner === faction) && portCount(match, at) > 0)
  }

  function updateThroneHolds() {
    if (single) return
    const tick = (match.year - 1) * turnsPerYear + match.turn
    const holds = { ...match.throneHolds }
    for (const [planet, { throne }] of worldsWithRules) {
      if (!throne || match.won[planet]) continue
      const owner = match.armies.find(unit => unit.at === throne)?.owner
      if (!seatById.has(owner)) {
        delete holds[throne]
        continue
      }
      const previous = holds[throne]
      const since = previous?.owner === owner ? previous.since : tick
      holds[throne] = { owner, since, turnsHeld: Math.min(turnsPerYear, tick - since), turnsRequired: turnsPerYear }
    }
    match.throneHolds = holds
  }

  function throneObjective(planet, viewer) {
    const region = worldsWithRules.get(planet.id).throne
    if (!region || single) return {}
    const hold = match.throneHolds[region]
    const progress = darkAt(region) && hold?.owner !== viewer ? {} : {
      holder: hold?.owner ?? null, turnsHeld: hold?.turnsHeld ?? 0,
    }
    return { throneObjective: { region, turnsRequired: turnsPerYear, ...progress } }
  }

  function planetSummary(planet) {
    const { natives } = planet
    const { salvage } = worldsWithRules.get(planet.id)
    const occupied = new Set(darkWorlds.has(planet.id) ? [] : match.armies.map(unit => unit.at))
    const flagshipPorts = match.won[planet.id] ? [] : planet.surface.filter(at => match.owners[at] && canLand(at, null, occupied, true))
      .map(at => ({ id: at, name: board.regions[at].name, owner: match.owners[at] }))
    return {
      id: planet.id, number: board.planets.indexOf(planet) + 1, name: planet.name, wonBy: match.won[planet.id] ?? null,
      ...throneObjective(planet),
      neutralLandingSites: match.won[planet.id] ? [] : planet.surface.filter(at => canLand(at, null, occupied))
        .map(at => ({ id: at, name: board.regions[at].name })),
      ...(flagshipPorts.length ? { flagshipPorts } : {}),
      ...(salvage ? { wrecks: salvage.sites.map(at => ({ id: at, name: board.regions[at].name, owner: match.owners[at] })) } : {}),
      ...(planet.customId ? { biome: planet.biome, rules: planetRules(planet) } : {}),
      ...(natives ? { natives: { id: natives.id, name: natives.name, armies: countBy(match.armies, unit => unit.owner === natives.id),
        supply: countBy(natives.hubs, at => match.owners[at] === natives.id) } } : {}),
      totals: Object.fromEntries([...seats.map(seat => seat.id), 'neutral'].map(id => {
        const controlled = planet.surface.filter(at => (match.owners[at] ?? 'neutral') === id)
        return [id, {
          metros: countBy(controlled, at => board.regions[at].metro),
          starports: controlled.reduce((sum, at) => sum + portCount(match, at), 0),
          armies: countBy(match.armies, unit => unit.owner === id && planetAt(unit.at) === planet.id),
          ...(controlled.some(at => board.regions[at].weaponDepot) ? { weaponDepots: countBy(controlled, at => board.regions[at].weaponDepot) } : {}),
        }]
      })),
    }
  }

  function hasPresence(id, planet) {
    return hasArmy(id, planet)
      || match.fleet.some(ship => ship.owner === id && ship.planet === planet.id && !ship.landed)
  }

  function hasArmy(id, planet) {
    return match.armies.some(unit => unit.owner === id && planetAt(unit.at) === planet.id)
  }

  function participating(planet) {
    return seats.filter(seat => hasPresence(seat.id, planet))
  }

  function openGround() {
    const isOpen = at => !match.won[planetAt(at)] && terrainAt(match, at) === 'land'
    return Object.fromEntries(Object.entries(board.ground).map(([at, links]) => [
      at, isOpen(at) ? links.filter(isOpen) : [],
    ]))
  }

  function correspondence(seat, planet, earliestYear = match.year) {
    return match.events.filter(event => event.type === 'message' && event.planet === planet && event.year >= earliestYear
      && (event.to === 'all' || event.from === seat.id || event.to === seat.id))
      .map(({ from, to, message, year, turn, round }) => ({ from, to, message, year, turn, round }))
  }

  function emperorIntel(seat) {
    const standings = seats.map(({ id, name }) => {
      const influence = new Set(board.planets.filter(planet => match.won[planet.id] === id || planet.surface.some(at => (
        match.owners[at] === id && (board.regions[at].metro || portCount(match, at) > 0)
      ))).map(planet => planet.id))
      for (const unit of match.armies) if (unit.owner === id) influence.add(planetAt(unit.at))
      return {
        id, name, planetsCaptured: countBy(Object.values(match.won), owner => owner === id),
        starships: countBy(match.fleet, ship => ship.owner === id), planetsWithInfluence: influence.size,
      }
    })
    const own = standings.find(faction => faction.id === seat.id)
    const rivals = standings.filter(faction => faction.id !== seat.id)
    const alerts = rivals.filter(faction => faction.planetsCaptured > 0 && faction.planetsCaptured === match.planetsToWin - 1)
      .map(({ name, planetsCaptured }) => `Caution: ${name} has captured ${planetsCaptured} ${planetsCaptured === 1 ? 'planet' : 'planets'} and is one world from victory.`)
    if (rivals.every(faction => own.starships > faction.starships)) {
      alerts.push('Fleet strength advantage. Consider using it as leverage.')
    }
    if (board.planets.length > 1 && own.planetsWithInfluence === 1) {
      alerts.push('Caution: Your system influence has been reduced to one planet. Consider invasion if possible.')
    }
    return { standings, ...(alerts.length ? { alerts } : {}) }
  }

  function admiralIntel(seat, planet, armies, ships) {
    const metros = victoryMetros(planet)
    const owned = countBy(metros, at => match.owners[at] === seat.id)
    const metropolises = { total: metros.length, owned, neutral: countBy(metros, at => !match.owners[at]) }
    const localArmies = armies.filter(unit => planetAt(unit.at) === planet.id)
    const orbitingShips = ships.filter(ship => !ship.landed)
    const ownArmies = localArmies.filter(unit => unit.owner === seat.id)
    const ownShips = orbitingShips.filter(ship => ship.owner === seat.id)
    const power = units => units.reduce((sum, unit) => sum + unitPower(unit), 0)
    const own = power(ownArmies) + power(ownShips)
    const total = power(localArmies) + power(orbitingShips)
    const hidden = darkWorlds.has(planet.id)
    const combatStrength = { ownArmies: ownArmies.length, ownStarships: ownShips.length, own, ...(!hidden ? {
      total, percent: total ? Math.round(100 * own / total) : 0,
    } : {}) }
    const alerts = []
    if (!match.won[planet.id]) {
      if (owned * 2 > metros.length) {
        alerts.push('Metropolis advantage. Consider how to secure the other metropolises.')
      }
      if (single && owned === majority(metros) - 1) {
        alerts.push('One more metropolis gives you a majority and wins the skirmish at Settlement.')
      }
      if (!single && metros.length - owned === 1 && !worldsWithRules.get(planet.id).throne) {
        const winsCampaign = countBy(Object.values(match.won), owner => owner === seat.id) + 1 >= match.planetsToWin
        alerts.push('Only one metropolis is outside our control. Secure it by all means possible. Taking it wins '
          + (winsCampaign ? 'the campaign!' : 'this planet!'))
      }
      if (owned === 1) {
        alerts.push('You have a weak hold on this world. Consider expanding to more metropolises or defending this one. '
          + 'Consider using or requesting starships to defend and expand.')
      }
      if (!hidden && total) {
        if (own * 2 > total) {
          alerts.push('Your combat strength is greater than all other factions combined. Consider using it as leverage or expanding control.')
        } else if (own * 4 < total) {
          alerts.push('Your combat strength is low this turn. Consider requesting support, using diplomacy, and defending.')
        }
      }
    }
    return { metropolises, combatStrength, ...(alerts.length ? { alerts } : {}) }
  }

  function localView(seat, planet, ground, detail) {
    const visible = new Set([...planet.surface, ...planet.surface.flatMap(at => ground[at])])
    const namedUnits = new Set((detail.menu ?? []).flatMap(entry => (entry.options ?? [])
      .filter(option => option?.unit).map(option => option.unit)))
    for (const unit of match.armies) if (namedUnits.has(unit.id)) visible.add(unit.at)
    const armies = match.armies.filter(unit => visible.has(unit.at) && canSeeArmy(seat.id, unit))
    const ships = match.fleet.filter(ship => ship.planet === planet.id)
    return {
      planet: { id: planet.id, name: planet.name, wonBy: match.won[planet.id] ?? null,
        ...throneObjective(planet, seat.id),
        ...(planet.natives ? { natives: { id: planet.natives.id, name: planet.natives.name } } : {}),
        ...(planet.customId ? { rules: planetRules(planet) } : {}) },
      regions: [...visible].map(at => {
        const { id, name, planet: world, bodyId, metro, starport, weaponDepot, stronghold, special } = board.regions[at]
        const body = planetById.get(world).bodies?.find(body => body.id === bodyId)
        const spiceStarports = spiceAt(match, at)
        return { id, name, ...(world !== planet.id ? { planet: planetById.get(world).name } : {}),
          ...(body ? { body: body.name } : {}),
          ...(metro ? { metro: true } : {}), ...(starport ? { starport: true } : {}),
          ...(weaponDepot ? { weaponDepot: true } : {}), ...(stronghold ? { stronghold: true } : {}),
          ...(permanentPorts(board.regions[at]) > 1 ? { starportCount: permanentPorts(board.regions[at]) } : {}),
          ...(spiceStarports ? { spiceStarports } : {}), ...(special ? { special: special.label } : {}),
          ...(special?.type === 'nativeHub' ? { nativeHub: true } : {}),
          ...(blocksOrbitalAt(at) ? { orbitalBlocked: true } : {}),
          ...(terrainAt(match, at) !== 'land' ? { impassable: true } : {}),
          owner: match.owners[at], links: ground[at].filter(to => visible.has(to)) }
      }),
      armies,
      ships: ships.map(ship => darkWorlds.has(planet.id) && ship.owner !== seat.id
        ? { id: ship.id, owner: ship.owner, planet: ship.planet, ...(ship.flagship ? { flagship: true } : {}) } : ship),
      supply: countBy(seat.id === planet.natives?.id ? planet.natives.hubs : planet.surface.filter(at => board.regions[at].metro),
        at => match.owners[at] === seat.id),
      planetNotebook: {
        intelReport: admiralIntel(seat, planet, armies, ships),
        briefing: planetNotebooks.get(seat.id)?.get(planet.id) ?? '',
      },
      correspondence: correspondence(seat, planet.id),
    }
  }

  async function ask(seat, stage, planet, detail, validate, fallback) {
    const roleView = planet ? { turn: match.turn, season, ...localView(seat, planet, openGround(), detail) } : {
      solarNotebook: {
        intelReport: emperorIntel(seat),
        planetReports: Object.fromEntries(solarNotebooks.get(seat.id)),
      },
    }
    const view = { stage, seat, seats, year: match.year, gameType: match.gameType, conflict: match.conflict,
      planetsToWin: match.planetsToWin, ...roleView, ...detail }
    emit('decision', { seat: seat.id, planet: planet?.id, stage, round: detail.round })
    if (human && (humanAdmirals || !planet)) {
      const imperial = !humanAdmirals && (stage === 'deployment' || stage === 'sanction')
      const targets = imperial ? seats.filter(other => other.id !== seat.id).map(other => other.id) : []
      const send = imperial ? (to, message) => {
        if (to !== 'all' && !targets.includes(to)) throw new Error('Choose an available recipient.')
        emit('message', { from: seat.id, to, message: readText(message) })
      } : undefined
      const result = await human.request({ view, validate, fallback, send, targets })
      signal?.throwIfAborted()
      if (result.expired) emit('fallback', { seat: seat.id, planet: planet?.id, stage, phase: match.phase, reason: 'Order timer expired' })
      return result.value
    }
    let error
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted()
      const reply = await decide(seat, structuredClone(view), error, signal)
      signal?.throwIfAborted()
      if (!reply || typeof reply !== 'object' || Array.isArray(reply)) {
        error = 'Return one valid JSON object.'
        continue
      }
      try {
        return validate(reply)
      } catch (invalid) {
        error = invalid.message
      }
    }
    emit('fallback', { seat: seat.id, planet: planet?.id, stage, phase: match.phase, reason: error })
    return fallback
  }

  async function decideGroup(tasks, simultaneous) {
    if (simultaneous) return Promise.all(tasks.map(task => task()))
    const decisions = []
    for (const task of tasks) decisions.push(await task())
    return decisions
  }

  function readDeployments(deployments, destinations) {
    if (!deployments || typeof deployments !== 'object' || Array.isArray(deployments)) {
      throw new Error('Return a deployments object keyed by starship ID.')
    }
    const entries = Object.entries(deployments)
    if (entries.some(([ship, planet]) => !destinations.has(ship) || (planet !== null && !destinations.get(ship).has(planet)))) {
      throw new Error('Use a listed ship and a planet eligible for that ship, or null for reserve.')
    }
    return entries
  }

  async function opening() {
    const planets = board.planets.map((planet, index) => {
      const metros = countBy(planet.surface, at => board.regions[at].metro)
      return {
        id: planet.id, number: index + 1, name: planet.name, metros,
        startingSlots: Math.min(seats.length, planetStartingSlots(planet, board)),
        ...(planet.customId ? { biome: planet.biome, rules: planetRules(planet) } : {}),
        starports: planet.surface.reduce((sum, at) => sum + permanentPorts(board.regions[at]), 0),
        gateways: countBy(board.gateways, pair => pair.some(at => planetAt(at) === planet.id)),
      }
    })
    const decrees = []
    if (!single && !humanAdmirals) {
      phase('Opening decrees')
      for (const seat of seats) {
        const message = await ask(seat, 'decree', null, { planets, decrees }, ({ decree }) => readText(decree),
          seat.name + ' will establish its presence across the system.')
        const decree = { from: seat.id, message }
        decrees.push(decree)
        emit('decree', decree)
      }
    }
    if (!single) phase('Starting planet preferences')
    const numbers = planets.map(planet => planet.number)
    const preferences = new Map()
    for (const seat of seats) {
      const rank = numbers.length === 1 ? numbers : await ask(seat, 'preferences', null, { planets, decrees }, ({ preferences: raw }) => {
        if (!Array.isArray(raw) || raw.length !== numbers.length || new Set(raw).size !== numbers.length
          || !raw.every(number => numbers.includes(number))) throw new Error('Rank every listed planet number exactly once.')
        return raw
      }, numbers)
      preferences.set(seat.id, rank)
    }
    const lottery = new Map(seats.map(({ id }) => [id, createHash('sha256').update(board.seed + ':' + id).digest('hex')]))
    const priority = (a, b) => lottery.get(a).localeCompare(lottery.get(b))
    const assigned = new Map(numbers.map(number => [number, []]))
    const starts = new Map(seats.map(({ id }) => [id, 0]))
    const place = (number, id) => {
      assigned.get(number).push(id)
      starts.set(id, starts.get(id) + 1)
    }
    // Give every faction one foothold before filling the remaining slots.
    const queue = seats.map(({ id }) => id).sort(priority)
    for (let rank = 0; rank < numbers.length; rank++) {
      for (const id of queue.filter(id => !starts.get(id))) {
        const number = preferences.get(id)[rank]
        if (assigned.get(number).length < planets[number - 1].startingSlots) place(number, id)
      }
    }
    phase('Starting metropolis claims')
    for (const { id: world, number, startingSlots: limit } of planets) {
      const rank = id => preferences.get(id).indexOf(number)
      const selected = assigned.get(number)
      const candidates = queue.filter(id => !selected.includes(id))
        .sort((a, b) => rank(a) - rank(b) || starts.get(a) - starts.get(b) || priority(a, b))
      for (const id of candidates.slice(0, limit - selected.length)) place(number, id)
      const planet = planetById.get(world)
      for (const id of selected.sort((a, b) => rank(a) - rank(b) || priority(a, b))) {
        const sites = planet.surface.filter(at => board.regions[at].metro && ruleAt(at) !== 'throne'
          && !isNativeHub(board.regions[at]) && !match.owners[at])
        const at = await ask(seatById.get(id), 'claim', planet, { sites, preference: rank(id) + 1 }, ({ metro }) => {
          if (!sites.includes(metro)) throw new Error('Choose one of the listed available metropolis region IDs.')
          return metro
        }, sites[0])
        match.armies = [...match.armies, newArmy(id, at)]
        match.owners = { ...match.owners, [at]: id }
        emit('openingClaim', { planet: planet.id, seat: id, at, preference: rank(id) + 1 }, true)
      }
    }
    match.openingComplete = true
  }

  let previousOrders
  function imperialView(seat, planets, orders) {
    return {
      planets, ...orders,
      ...(!orders && previousOrders ? { previousOrders } : {}),
      correspondence: correspondence(seat, undefined, match.year - 1),
    }
  }

  async function dispatch(seat, stage, planet, recipients, detail) {
    const reply = await ask(seat, stage, planet, { ...detail, recipients }, ({ to, message }) => {
      if (to === null) return null
      if (to !== 'all' && !recipients.includes(to)) {
        throw new Error('Use a listed faction ID (' + recipients.join(', ') + '), "all" to broadcast, or null to pass.')
      }
      return { from: seat.id, to, message: readText(message) }
    }, null)
    if (reply) emit('message', { planet: planet?.id, round: detail.round, ...reply })
  }

  async function yearStart(active, salvageAwards) {
    replenishFleet(match, fleetSerials, { opening: match.year === 1 })
    if (single) {
      phase('Automatic fleet assignments')
      match.fleet = match.fleet.map(ship => ({ ...ship, planet: active[0]?.id ?? null }))
      emit('deployments', { ships: match.fleet }, true)
      return
    }
    const planets = board.planets.map(planetSummary)
    if (!human) {
      phase('Imperial deliberations')
      const rounds = seats.length >= 5 ? 3 : 2
      for (let round = 1; round <= rounds; round++) {
        for (const seat of seats) {
          const recipients = seats.filter(other => other.id !== seat.id).map(other => other.id)
          await dispatch(seat, 'imperialConference', null, recipients,
            { ...imperialView(seat, planets), round, rounds, salvageAwards })
        }
      }
    }
    // Year 1 grants the opening ship automatically. Later orders lock before any trade is revealed.
    const orders = match.year === 1 ? { sanctions: [], trades: [], commissions: [] }
      : await imperialOrders(planets, salvageAwards)
    if (match.year > 1) replenishFleet(match, fleetSerials, { ...orders, salvageAwards })
    phase('Fleet assignments')
    const deploymentTasks = []
    const openPlanets = active.map(planet => planet.id)
    const flagshipDestinations = new Set(openPlanets)
    for (const seat of seats) {
      const fleet = match.fleet.filter(ship => ship.owner === seat.id)
      const ships = fleet.map(ship => ship.id)
      const flagships = fleet.filter(ship => ship.flagship).map(ship => ship.id)
      const barred = new Set(orders.sanctions.filter(sanction => sanction.target === seat.id).map(sanction => sanction.planet))
      const eligiblePlanets = openPlanets.filter(planet => !barred.has(planet))
      const flagshipPlanets = flagships.length ? openPlanets : []
      if (!ships.length || (!eligiblePlanets.length && !flagshipPlanets.length)) continue
      const regularDestinations = new Set(eligiblePlanets)
      const destinations = new Map(fleet.map(ship => [ship.id, ship.flagship ? flagshipDestinations : regularDestinations]))
      deploymentTasks.push(() => ask(seat, 'deployment', null, { ...imperialView(seat, planets, orders), ships, eligiblePlanets,
        ...(flagships.length ? { flagships, flagshipPlanets } : {}) },
        ({ deployments }) => readDeployments(deployments, destinations), []))
    }
    const assignments = new Map((await decideGroup(deploymentTasks, !!human)).flat())
    match.fleet = match.fleet.map(ship => ({ ...ship, planet: assignments.get(ship.id) ?? null }))
    emit('deployments', { ships: match.fleet }, true)
    if (match.year > 1) previousOrders = { year: match.year, ...orders }
    if (humanAdmirals) return
    phase('Admiral briefings')
    const briefingTasks = []
    for (const seat of seats) {
      const notePlanets = active.filter(planet => hasPresence(seat.id, planet)).map(({ id, name }) => ({ id, name }))
      if (!notePlanets.length) continue
      briefingTasks.push(async () => ({ seat, notes: await ask(seat, 'briefings', null, {
        ...imperialView(seat, planets, orders), notePlanets, deployedFleet: match.fleet,
      }, ({ planetNotes }) => {
        if (!planetNotes || typeof planetNotes !== 'object' || Array.isArray(planetNotes)
          || Object.keys(planetNotes).length !== notePlanets.length
          || notePlanets.some(planet => !Object.hasOwn(planetNotes, planet.id))) {
          throw new Error('Use exactly these planet IDs as keys in planetNotes. ' + notePlanets.map(({ id }) => id).join(', ') + '.')
        }
        return notePlanets.map(({ id }) => [id, readNotes(planetNotes[id])])
      }, notePlanets.map(({ id }) => [id, 'Protect and capture metropolises and starports. Assigned ships can land at vacant neutral starports to open a front.'])) }))
    }
    for (const { seat, notes } of await decideGroup(briefingTasks, !!human)) {
      for (const [planet, note] of notes) planetNotebooks.get(seat.id).set(planet, note)
    }
  }

  async function imperialOrders(planets, salvageAwards) {
    phase('Imperial orders')
    const eligiblePlanets = planets.filter(planet => !planet.wonBy).map(planet => planet.id)
    const tasks = seats.map(seat => async () => {
      const targets = seats.filter(other => other.id !== seat.id).map(other => other.id)
      const fleetSlots = controlledPorts(match, seat.id)
      return ask(seat, 'sanction', null, {
        ...imperialView(seat, planets), targets, eligiblePlanets, fleetSlots, salvageAwards,
      }, ({ sanction, flagship, trade }) => {
        if (flagship !== undefined && typeof flagship !== 'boolean') throw new Error('Use true to commission a flagship.')
        if (Number(sanction != null) + Number(!!flagship) + Number(trade != null) > 1) {
          throw new Error('Choose only one imperial order: sanction, flagship or trade.')
        }
        if (trade != null) {
          if (!targets.includes(trade)) throw new Error('Choose one other faction ID from targets for your trade agreement.')
          return { from: seat.id, trade }
        }
        if (flagship) {
          if (fleetSlots < 2) throw new Error('Commissioning a flagship requires two starships from controlled starports.')
          return { from: seat.id, flagship: true }
        }
        if (sanction === null) return null
        if (!sanction || !targets.includes(sanction.target) || !eligiblePlanets.includes(sanction.planet)) {
          throw new Error('Sanction one listed rival on one eligible planet, offer a trade, or pass with {"sanction":null}.')
        }
        return { from: seat.id, target: sanction.target, planet: sanction.planet }
      }, null)
    })
    const decisions = (await decideGroup(tasks, !!human)).filter(Boolean)
    const sanctions = decisions.filter(order => order.planet)
    const commissions = decisions.filter(order => order.flagship).map(order => order.from)
    const trades = decisions.filter(order => order.trade).map(({ from, trade }) => ({ from, target: trade }))
    const forYear = match.year
    emit('sanctions', { forYear, sanctions })
    if (commissions.length) emit('flagshipOrders', { forYear, factions: commissions })
    if (trades.length) emit('tradeAgreements', { forYear, trades })
    return { sanctions, commissions, trades }
  }

  function awardSalvage() {
    const awards = []
    for (const planet of board.planets) {
      const { salvage } = worldsWithRules.get(planet.id)
      if (!salvage) continue
      const owner = match.owners[salvage.sites[0]]
      if (!seatById.has(owner) || !salvage.sites.every(at => match.owners[at] === owner)) continue
      awards.push({ planet: planet.id, owner })
    }
    if (awards.length) emit('flagshipSalvage', { forYear: match.year + 1, awards })
    return awards
  }

  async function conference(active) {
    const fronts = active.map(planet => ({ planet, players: participating(planet) }))
      .filter(({ players }) => players.length >= 3)
    if (!fronts.length) return
    phase('Planetary deliberations')
    for (const { planet, players } of fronts) {
      const rounds = players.length === 3 ? 1 : 2
      for (let round = 1; round <= rounds; round++) {
        for (const seat of players) {
          if (rounds === 2 && round === 1 && !hasArmy(seat.id, planet)) continue
          const recipients = players.filter(other => other.id !== seat.id).map(other => other.id)
          await dispatch(seat, 'conference', planet, recipients, { round, rounds })
        }
      }
    }
  }

  function sample(sites, event) {
    const rank = at => createHash('sha256').update(JSON.stringify([board.seed, match.year, event, at])).digest('hex')
    return sites.map(at => [at, rank(at)]).sort((a, b) => a[1].localeCompare(b[1])).map(([at]) => at)
  }

  function trainElites(active) {
    const selected = new Set()
    for (const planet of active) {
      const depots = planet.surface.filter(at => board.regions[at].weaponDepot)
      if (!depots.length) continue
      for (const seat of seats) {
        const count = countBy(depots, at => match.owners[at] === seat.id)
        if (!count) continue
        const local = match.armies.filter(unit => unit.owner === seat.id && planetAt(unit.at) === planet.id).map(unit => unit.id)
        for (const id of sample(local, 'elite:' + planet.id + ':' + seat.id).slice(0, count)) selected.add(id)
      }
    }
    if (!selected.size) return
    match.armies = match.armies.map(unit => selected.has(unit.id) ? { ...unit, elite: true } : unit)
    emit('eliteTraining', { units: match.armies.filter(unit => selected.has(unit.id)) }, true)
  }

  function beginPlanetYear(active) {
    for (const planet of active) {
      const { spice, fords, tidalBasins } = worldsWithRules.get(planet.id)
      if (spice.length) {
        const [at] = sample(spice, 'spice blow')
        const spiceStarports = spiceAt(match, at) + 2
        match.regionChanges = { ...match.regionChanges, [at]: { spiceStarports } }
        emit('spiceBlow', { planet: planet.id, at, added: 2, spiceStarports }, true)
      }
      if (match.year === 1) continue
      const switching = match.year % 2 === 0 ? tidalBasins : [...fords, ...tidalBasins]
      if (!switching.length) continue
      const opened = switching.filter(at => terrainAt(match, at) !== 'land')
      const closed = switching.filter(at => terrainAt(match, at) === 'land')
      const flooding = new Set(closed)
      const lost = match.armies.filter(unit => flooding.has(unit.at))
      match.regionChanges = { ...match.regionChanges, ...Object.fromEntries([
        ...opened.map(at => [at, { terrain: 'land' }]), ...closed.map(at => [at, { terrain: 'ocean' }]),
      ]) }
      match.armies = match.armies.filter(unit => !flooding.has(unit.at))
      match.owners = { ...match.owners, ...Object.fromEntries(closed.map(at => [at, null])) }
      if (lost.length) {
        const recovering = floodRebuilds.get(planet.id) ?? new Set()
        for (const unit of lost) recovering.add(unit.owner)
        floodRebuilds.set(planet.id, recovering)
      }
      emit('tide', { planet: planet.id, opened, closed, lost }, true)
    }
  }

  function strikeDeserts(open) {
    for (const planet of open) {
      const { spice } = worldsWithRules.get(planet.id)
      if (!spice.length || match.won[planet.id]) continue
      const hit = new Set(sample(spice, 'sandworms').slice(0, 2))
      const strikes = [...hit].map(at => ({
        at, previous: match.owners[at], spiceStarports: spiceAt(match, at), lost: match.armies.filter(unit => unit.at === at),
      }))
      match.regionChanges = { ...match.regionChanges }
      match.owners = { ...match.owners }
      for (const at of hit) {
        delete match.regionChanges[at]
        match.owners[at] = null
      }
      match.armies = match.armies.filter(unit => !hit.has(unit.at))
      emit('sandworms', { planet: planet.id, strikes }, true)
    }
  }

  function scatterSpores(open) {
    const moves = match.events.findLast(event => event.year === match.year && event.turn === 2 && event.type === 'moves')
    const transit = match.events.findLast(event => event.year === match.year && event.turn === 1 && event.type === 'moves')
    for (const planet of open) {
      const { spores } = worldsWithRules.get(planet.id)
      if (!spores.length || match.won[planet.id]) continue
      const sites = new Set(spores)
      const factions = participating(planet).map(seat => seat.id)
      if (factions.length < 2) continue
      const exposedArmies = new Set(match.armies.filter(unit => sites.has(unit.at)).map(unit => unit.id))
      for (const { unit, order, result } of moves?.outcomes ?? []) {
        if (order.action === 'support' && result === 'supported' && sites.has(order.to)) exposedArmies.add(unit.id)
      }
      const orbitalTargets = new Set(match.armies.filter(unit => sites.has(unit.at)).map(unit => unit.id))
      for (const { unit, order } of transit?.outcomes ?? []) {
        if (sites.has(order.action === 'move' ? order.to : unit.at)) orbitalTargets.add(unit.id)
      }
      const changes = []
      function switchFaction(unit) {
        const [owner] = sample(factions.filter(id => id !== unit.owner), 'spores:' + unit.id)
        changes.push({ id: unit.id, from: unit.owner, to: owner })
        return { ...unit, owner, originalOwner: unit.owner }
      }
      match.armies = match.armies.map(unit => exposedArmies.has(unit.id) ? switchFaction(unit) : unit)
      match.fleet = match.fleet.map(ship => ship.planet === planet.id && ship.mission === 'support'
        && orbitalTargets.has(ship.target) ? switchFaction(ship) : ship)
      if (changes.length) {
        updateThroneHolds()
        emit('spores', { planet: planet.id, changes }, true)
      }
    }
  }

  function returnSporeUnits() {
    const returns = new Map()
    function restore(unit, planet) {
      const { originalOwner, ...restored } = unit
      const changes = returns.get(planet) ?? []
      changes.push({ id: unit.id, from: unit.owner, to: originalOwner })
      returns.set(planet, changes)
      return { ...restored, owner: originalOwner }
    }
    match.armies = match.armies.map(unit => unit.originalOwner ? restore(unit, planetAt(unit.at)) : unit)
    match.fleet = match.fleet.map(ship => ship.originalOwner ? restore(ship, ship.planet) : ship)
    if (returns.size) updateThroneHolds()
    for (const [planet, changes] of returns) emit('sporesCleared', { planet, changes }, true)
  }

  function readMissions(raw = [], orbital) {
    const { availableShips = [], supportable = [] } = orbital
    if (!Array.isArray(raw)) throw new Error('Return a missions array.')
    const used = new Set()
    return raw.map(mission => {
      const { id, action, target } = mission ?? {}
      if (!availableShips.includes(id) || used.has(id)) throw new Error('Use each listed starship at most once in Transit.')
      if (action === 'land') {
        if (!landingSitesFor(orbital, id).includes(target)) {
          throw new Error('Land each starship at a vacant site listed in landingSites for regular ships or flagshipLandingSites for flagships.')
        }
      } else if (action !== 'support' || !supportable.includes(target)) {
        throw new Error('Use support with a listed army or land with a listed landing site.')
      }
      used.add(id)
      return { id, action, target }
    })
  }

  async function tacticalRound(active) {
    const tactics = { ground: openGround(), regions: board.regions }
    const transit = season === 'Transit'
    phase(season + ' orders')
    const orders = {}
    const missions = new Map()
    const tasks = []
    for (const seat of seats) {
      const visibleArmies = match.armies.filter(unit => canSeeArmy(seat.id, unit))
      const visibleOccupied = new Set(visibleArmies.map(unit => unit.at))
      const menus = moveOptions(tactics, visibleArmies, seat.id)
      for (const planet of active) {
        const menu = menus.filter(entry => planetAt(entry.at) === planet.id)
        const fleet = transit ? match.fleet.filter(ship => ship.planet === planet.id && ship.owner === seat.id && !ship.landed) : []
        const availableShips = fleet.map(ship => ship.id)
        const flagships = fleet.filter(ship => ship.flagship).map(ship => ship.id)
        const landingSites = fleet.some(ship => !ship.flagship) ? planet.surface.filter(at => canLand(at, seat.id, visibleOccupied)) : []
        const flagshipLandingSites = flagships.length ? planet.surface.filter(at => canLand(at, seat.id, visibleOccupied, true)) : []
        const supportable = visibleArmies.filter(unit => planetAt(unit.at) === planet.id && !blocksOrbitalAt(unit.at))
          .map(unit => unit.id)
        const orbital = availableShips.length && (supportable.length || landingSites.length || flagshipLandingSites.length)
          ? { availableShips, supportable, landingSites, ...(flagships.length ? { flagships, flagshipLandingSites } : {}) } : {}
        if (!menu.length && !orbital.availableShips) continue
        tasks.push(() => ask(seat, 'orders', planet, { menu, ...orbital }, raw => ({
          orders: lockOrders(raw.orders, menu),
          missions: readMissions(raw.missions, orbital),
        }), { orders: Object.fromEntries(menu.map(entry => [entry.id, hold])), missions: [] }))
      }
    }
    for (const locked of await decideGroup(tasks, humanAdmirals)) {
      Object.assign(orders, locked.orders)
      for (const mission of locked.missions) missions.set(mission.id, mission)
    }
    for (const planet of active) {
      const { natives } = planet
      if (!natives) continue
      const menu = moveOptions(tactics, match.armies.filter(unit => canSeeArmy(natives.id, unit)), natives.id).map(entry => ({
        ...entry, options: entry.options.filter(option => !option.to || planetAt(option.to) === planet.id),
      }))
      if (!menu.length) continue
      const observation = localView(natives, planet, tactics.ground, { menu })
      const response = campaignDemo(natives, { ...observation, stage: 'orders', menu, season })
      Object.assign(orders, lockOrders(response.orders, menu))
    }
    const support = new Map()
    const landingOrders = new Map()
    const fleetById = new Map(match.fleet.map(ship => [ship.id, ship]))
    for (const { id, action, target } of missions.values()) {
      const ship = fleetById.get(id)
      if (action === 'land') landingOrders.set(id, { to: target, flagship: ship.flagship })
      else support.set(target, (support.get(target) ?? 0) + unitPower(ship))
    }
    const blockedOrbitalSupport = new Map()
    for (const [unit, order] of Object.entries(orders)) {
      if (order.action === 'move' && support.has(unit) && blocksOrbitalAt(order.to)) {
        support.delete(unit)
        blockedOrbitalSupport.set(unit, { unit, at: order.to })
      }
    }
    const result = resolveMoves(tactics, match.armies, orders, support, landingOrders)
    match.armies = result.units
    updateThroneHolds()
    if (transit) {
      const landings = []
      const bouncedLandings = []
      match.fleet = match.fleet.map(ship => {
        const mission = missions.get(ship.id)
        if (!mission) return ship
        const { action, target } = mission
        if (action === 'support' && blockedOrbitalSupport.has(target)) return ship
        if (action === 'land') {
          if (!result.landed.has(ship.id)) {
            bouncedLandings.push({ ship: ship.id, at: target })
            return ship
          }
          const unit = newArmy(ship.owner, target, { temporary: true, elite: ship.flagship })
          landings.push({ ship: ship.id, unit })
          return { ...ship, mission: action, target, landed: true }
        }
        return { ...ship, mission: action, target }
      })
      match.armies = [...match.armies, ...landings.map(({ unit }) => unit)]
      emit('missions', { ships: match.fleet.filter(ship => ship.mission), landings,
        ...(bouncedLandings.length ? { bouncedLandings } : {}) }, true)
    }
    emit('moves', { outcomes: result.outcomes,
      ...(blockedOrbitalSupport.size ? { blockedOrbitalSupport: [...blockedOrbitalSupport.values()] } : {}) }, true)
    if (!result.retreats.length) return
    phase(season + ' retreats')
    const choices = {}
    const allowed = new Map(result.retreats.map(({ unit, options }) => [unit.id, options]))
    for (const planet of active) {
      for (const { unit, options } of result.retreats) {
        if (unit.owner === planet.natives?.id) choices[unit.id] = options.find(at => planetAt(at) === planet.id) ?? null
      }
      for (const seat of seats) {
        const ownOccupied = new Set(match.armies.filter(unit => unit.owner === seat.id).map(unit => unit.at))
        const menu = result.retreats.filter(({ unit }) => unit.owner === seat.id && planetAt(unit.at) === planet.id)
          .map(({ unit, options }) => ({ id: unit.id, at: unit.at, options: [null, ...tactics.ground[unit.at].filter(to =>
            darkAt(unit.at) || darkAt(to) ? !ownOccupied.has(to) : options.includes(to))] }))
        if (!menu.some(entry => entry.options.length > 1)) continue
        const selected = await ask(seat, 'retreats', planet, { menu }, ({ retreats }) => {
          if (!Array.isArray(retreats) || retreats.length !== menu.length) throw new Error('List one retreat per unit.')
          const result = {}
          for (const { id, to } of retreats) {
            if (Object.hasOwn(result, id) || !menu.find(entry => entry.id === id)?.options.includes(to)) {
              throw new Error('Choose a listed retreat destination or null for each unit.')
            }
            result[id] = to
          }
          return result
        }, {})
        for (const [id, to] of Object.entries(selected)) choices[id] = allowed.get(id).includes(to) ? to : null
      }
    }
    const retreats = resolveRetreats(match.armies, result.retreats, choices)
    match.armies = retreats.units
    updateThroneHolds()
    emit('retreats', { outcomes: retreats.outcomes }, true)
  }

  function settlement(active) {
    const owners = { ...match.owners }
    const won = { ...match.won }
    const captures = []
    for (const { at, owner } of match.armies) {
      if (owners[at] === owner) continue
      captures.push({ at, owner, previous: owners[at] })
      owners[at] = owner
    }
    for (const planet of active) {
      const metros = victoryMetros(planet)
      const { throne } = worldsWithRules.get(planet.id)
      const throneHold = match.throneHolds[throne]
      const winner = single ? seats.find(({ id }) => countBy(metros, at => owners[at] === id) >= majority(metros))?.id
        : throne ? throneHold?.owner : owners[metros[0]]
      if (!seatById.has(winner)) continue
      if (!single && (throne ? throneHold.turnsHeld < turnsPerYear : !metros.every(at => owners[at] === winner))) continue
      won[planet.id] = winner
      if (!single) for (const at of planet.surface) if (terrainAt(match, at) === 'land') owners[at] = winner
    }
    match.owners = owners
    match.won = won
    match.armies = match.armies.filter(unit => !won[planetAt(unit.at)])
    const victories = active.filter(planet => won[planet.id]).map(planet => ({ planet: planet.id, winner: won[planet.id] }))
    emit('settlement', { captures, victories }, true)
    match.winners = seats.filter(seat => countBy(Object.values(won), owner => owner === seat.id) >= match.planetsToWin).map(seat => seat.id)
  }

  async function adjustArmies(active) {
    const yearStart = match.turn === 0
    phase(yearStart ? 'Year-start replenishment' : 'Supply adjustments')
    const occupied = new Set(match.armies.map(unit => unit.at))
    const newArmies = []
    const disbanded = new Set()
    for (const planet of active.filter(planet => !match.won[planet.id])) {
      const recovering = floodRebuilds.get(planet.id)
      const locals = seats.filter(seat => yearStart || hasPresence(seat.id, planet) || recovering?.has(seat.id))
      if (planet.natives) locals.push(planet.natives)
      for (const seat of locals) {
        const native = seat === planet.natives
        const centers = native ? seat.hubs : planet.surface.filter(at => board.regions[at].metro)
        const owned = centers.filter(at => match.owners[at] === seat.id)
        if (!owned.length) recovering?.delete(seat.id)
        const units = match.armies.filter(unit => unit.owner === seat.id && planetAt(unit.at) === planet.id
          && !unit.temporary).map(unit => unit.id)
        const budget = owned.length - units.length
        const sites = budget > 0 ? owned.filter(at => terrainAt(match, at) === 'land' && !occupied.has(at)) : []
        if (!sites.length && (yearStart || budget >= 0)) continue
        const fallback = { ...noChanges, remove: units.slice(Math.max(0, units.length + budget)) }
        const selected = yearStart || native ? campaignDemo(seat, { stage: 'supply', budget, sites, removable: units })
          : await ask(seat, 'supply', planet, { budget, sites, removable: units }, ({ build, remove }) => {
            if (!Array.isArray(build) || !Array.isArray(remove) || build.length > Math.max(0, budget)
              || remove.length !== Math.max(0, -budget) || new Set(build).size !== build.length
              || new Set(remove).size !== remove.length || !build.every(at => sites.includes(at))
              || !remove.every(id => units.includes(id))) throw new Error('Use the listed build or removal choices within your budget.')
            return { build, remove }
          }, fallback)
        for (const id of selected.remove) disbanded.add(id)
        if (selected.build.length) recovering?.delete(seat.id)
        for (const at of selected.build) newArmies.push(newArmy(seat.id, at))
      }
    }
    match.armies = [...match.armies.filter(unit => !disbanded.has(unit.id)), ...newArmies]
    updateThroneHolds()
    if (newArmies.length || disbanded.size) emit('supply', { builds: newArmies, removed: [...disbanded] }, true)
  }

  async function reportToEmperor(active, enrolled) {
    phase('Planet reports')
    for (const planet of active) {
      const participants = new Set([...enrolled.get(planet.id), ...participating(planet).map(seat => seat.id)])
      const results = match.events.filter(event => event.year === match.year && ['moves', 'retreats', 'settlement'].includes(event.type))
        .map(event => ({
          turn: event.turn, season: event.season, type: event.type,
          outcomes: event.outcomes?.filter(outcome => [outcome.unit.at, outcome.to ?? outcome.order?.to]
            .some(at => at && planetAt(at) === planet.id)),
          captures: event.captures?.filter(capture => planetAt(capture.at) === planet.id),
        }))
      const worldEvents = match.events.filter(event => event.year === match.year && event.planet === planet.id
        && ['spiceBlow', 'sandworms', 'tide', 'spores', 'sporesCleared'].includes(event.type)).map(({ snapshot, ...event }) => event)
      for (const id of participants) {
        const visibleResults = results.map(event => ({ ...event,
          outcomes: event.outcomes?.filter(outcome => canSeeArmy(id, outcome.unit, outcome.to ?? outcome.order?.to)),
          captures: event.captures?.filter(capture => capture.owner === id || !darkAt(capture.at)),
        }))
        const note = await ask(seatById.get(id), 'notebook', planet, { results: visibleResults, worldEvents, summary: planetSummary(planet) },
          raw => readNotes(raw.notes), '')
        if (note) solarNotebooks.get(id).set(planet.id, { year: match.year, notes: note })
      }
    }
  }

  emit('setup', {}, true)
  try {
    if (humanAdmirals && match.diplomacy) {
      human.openSystemDiplomacy?.((from, to, message) => {
        if (to !== 'all' && (to === from || !seatById.has(to))) throw new Error('Choose an available recipient.')
        emit('message', { from, to, message: readText(message) })
      })
    }
    if (!match.openingComplete) await opening()
    let salvageAwards = []
    for (let year = 1; year <= match.maxYears; year++) {
      signal?.throwIfAborted()
      match.year = year
      match.turn = 0
      match.board = board = clockBoard(board, year, 0)
      season = null
      const active = board.planets.filter(planet => !match.won[planet.id])
      beginPlanetYear(active)
      updateThroneHolds()
      await adjustArmies(active)
      trainElites(active)
      await yearStart(active, salvageAwards)
      const enrolled = reportsEnabled ? new Map(active.map(planet => [planet.id, new Set(participating(planet).map(seat => seat.id))])) : null
      for (let turn = 1; turn <= turnsPerYear; turn++) {
        const open = active.filter(planet => !match.won[planet.id])
        if (!open.length || match.winners.length) break
        match.turn = turn
        match.board = board = clockBoard(board, year, turn)
        season = turn % 2 ? 'Transit' : 'Settlement'
        if (season === 'Transit') {
          match.fleet = match.fleet.map(({ mission, target, ...ship }) => ship)
          if (match.diplomacy && !humanAdmirals) await conference(open)
        }
        await tacticalRound(open)
        if (enrolled) {
          for (const planet of open) {
            const participants = enrolled.get(planet.id)
            for (const seat of participating(planet)) participants.add(seat.id)
          }
        }
        if (season === 'Settlement') {
          phase('Settlement claims')
          settlement(open)
          if (turn === turnsPerYear) returnSporeUnits()
          if (!match.winners.length) await adjustArmies(open)
          if (turn === 2 && !match.winners.length) scatterSpores(open)
          if (turn === turnsPerYear) strikeDeserts(open)
        }
      }
      const expiredLandings = match.armies.filter(unit => unit.temporary)
      if (expiredLandings.length) {
        match.armies = match.armies.filter(unit => !unit.temporary)
        updateThroneHolds()
        emit('landingsExpired', { units: expiredLandings }, true)
      }
      if (enrolled) await reportToEmperor(active, enrolled)
      season = null
      const finished = !!match.winners.length || Object.keys(match.won).length === board.planets.length || year === match.maxYears
      if (!finished) salvageAwards = awardSalvage()
      match.armies = match.armies.map(({ elite, ...unit }) => unit)
      const old = match.fleet
      replenishFleet(match, fleetSerials)
      emit('fleet', {
        added: match.fleet.filter(ship => !old.some(previous => previous.id === ship.id)),
        removed: old.filter(ship => !match.fleet.some(next => next.id === ship.id)),
      }, true)
      if (finished) break
    }
    match.status = 'finished'
    match.phase = 'Complete'
    emit('finished', { winners: match.winners }, true)
  } catch (error) {
    match.status = signal?.aborted ? 'stopped' : 'failed'
    match.phase = signal?.aborted ? 'Stopped' : 'Failed'
    emit(match.status, { message: signal?.aborted ? 'Campaign stopped.' : error.message }, true)
  }
  return match
}
