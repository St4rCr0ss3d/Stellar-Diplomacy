import { parseArgs } from 'node:util'
import { createDemo, loadPlayers } from './lib/players.js'
import { createCampaign, playCampaign } from './lib/campaign.js'
import { newReplayId, saveReplay } from './lib/replays.js'

async function main() {
  const { values } = parseArgs({
    options: {
      demo: { type: 'boolean' }, config: { type: 'string' }, help: { type: 'boolean' }, seed: { type: 'string' },
      seats: { type: 'string' }, planets: { type: 'string' }, 'max-years': { type: 'string' }, gateways: { type: 'string' },
      'obstacle-percent': { type: 'string' },
      'no-diplomacy': { type: 'boolean' }, 'faction-name': { type: 'string', multiple: true },
      'custom-planet': { type: 'string', multiple: true },
    },
  })
  if (values.help) {
    console.log('npm run agents -- (--demo | --config FILE) [--seed NAME] [--max-years N] [--seats N] [--planets N]')
    console.log('Options: --gateways N --obstacle-percent N --no-diplomacy --custom-planet ID (repeatable) --faction-name NAME (repeat in seat order)')
    return
  }
  if (!!values.demo === !!values.config) throw new Error('Use either --demo or --config FILE. See --help.')
  const numeric = key => values[key] === undefined ? undefined : Number(values[key])
  const { seats, decide } = values.demo ? createDemo(numeric('seats')) : await loadPlayers(values.config)
  const match = createCampaign(seats, {
    seed: values.seed, planets: numeric('planets'), maxYears: numeric('max-years'),
    gateways: numeric('gateways'), obstaclePercent: numeric('obstacle-percent'),
    diplomacy: !values['no-diplomacy'], factionNames: values['faction-name'], customPlanets: values['custom-planet'],
  })
  const actors = [...match.seats, ...match.board.planets.flatMap(planet => planet.natives ? [planet.natives] : [])]
  const name = id => actors.find(seat => seat.id === id)?.name
  const world = id => match.board.planets.find(planet => planet.id === id)?.name
  const place = id => {
    const region = match.board.regions[id]
    return region.name + ' on ' + world(region.planet)
  }
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  console.log('Stellar Diplomacy · Planetary Campaign · ' + match.board.seed)
  await playCampaign(match, decide, {
    signal: controller.signal,
    onEvent(event) {
      if (event.type === 'phase') {
        const period = event.season ? ' · Turn ' + event.turn + ' · ' + event.season : ''
        console.log('Year ' + event.year + period + ' · ' + event.name)
      }
      if (event.type === 'message') {
        const audience = event.to === 'all' ? 'Everyone' : name(event.to)
        console.log('  ' + (world(event.planet) ?? 'Imperial') + ' · ' + name(event.from) + ' → ' + audience + ' · ' + event.message)
      }
      if (event.type === 'decree') console.log('  ' + name(event.from) + ' decrees · ' + event.message)
      if (event.type === 'openingClaim') console.log('  ' + name(event.seat) + ' starts at ' + place(event.at))
      if (event.type === 'spiceBlow') console.log('  Spice blow · ' + place(event.at) + ' gained ' + event.added + ' spice starports')
      if (event.type === 'spores' || event.type === 'sporesCleared') {
        const effect = event.type === 'spores' ? 'Hallucinogenic spores' : 'Spores wear off'
        for (const { id, from, to } of event.changes) console.log('  ' + effect + ' · ' + id + ' · ' + name(from) + ' → ' + name(to))
      }
      if (event.type === 'sandworms') {
        for (const { at, lost, spiceStarports } of event.strikes) {
          console.log('  Sandworms neutralized ' + place(at) + ' · ' + lost.length + ' armies and ' + spiceStarports + ' spice starports lost')
        }
      }
      if (event.type === 'tide') {
        console.log('  Open fords · ' + event.opened.map(place).join(', '))
        console.log('  Flooded fords · ' + event.closed.map(place).join(', ') + ' · ' + event.lost.length + ' armies lost')
      }
      if (event.type === 'deployments') {
        for (const { id, owner, planet, flagship } of event.ships) console.log('  ' + name(owner) + ' assigned ' + (flagship ? 'flagship ' : '') + id + ' · ' + (world(planet) ?? 'Reserve'))
      }
      if (event.type === 'eliteTraining') {
        for (const unit of event.units) console.log('  ' + name(unit.owner) + ' trained ' + unit.id + ' as an elite at ' + place(unit.at))
      }
      if (event.type === 'missions') {
        for (const { ship, unit } of event.landings ?? []) console.log('  ' + ship + ' landed at ' + place(unit.at) + ' as ' + (unit.elite ? 'elite ' : '') + unit.id)
        for (const { ship, at } of event.bouncedLandings ?? []) console.log('  ' + ship + ' bounced on landing at ' + place(at))
      }
      if (event.type === 'landingsExpired') {
        for (const unit of event.units) console.log('  ' + unit.id + ' ended its landing deployment at ' + place(unit.at))
      }
      if (event.type === 'sanctions') {
        for (const { from, target, planet } of event.sanctions) {
          console.log('  ' + name(from) + ' barred ' + name(target) + ' from ' + world(planet) + ' in Year ' + event.forYear)
        }
      }
      if (event.type === 'tradeAgreements') {
        for (const { from, target } of event.trades) {
          console.log('  ' + name(from) + ' granted ' + name(target) + ' one extra starship for Year ' + event.forYear)
        }
      }
      if (event.type === 'flagshipOrders') {
        for (const faction of event.factions) console.log('  ' + name(faction) + ' commissioned a flagship for Year ' + event.forYear)
      }
      if (event.type === 'moves') {
        for (const { unit, order, result, dislodged } of event.outcomes) {
          if (order.action === 'hold' && !dislodged) continue
          const destination = order.to ? ' → ' + place(order.to) : ''
          console.log('  ' + unit.id + ' at ' + place(unit.at) + ' · ' + order.action + destination + ' · ' + result)
        }
      }
      if (event.type === 'settlement') {
        for (const { at, owner } of event.captures) console.log('  ' + name(owner) + ' captured ' + place(at))
        for (const { planet, winner } of event.victories) console.log('  ' + name(winner) + ' secured ' + world(planet))
      }
      if (event.type === 'fallback') {
        const action = event.stage === 'imperialConference' ? ' passed discussion.'
          : ' used the default for ' + event.phase + '. ' + event.reason
        console.log('  ' + name(event.seat) + action)
      }
      if (event.type === 'failed' || event.type === 'stopped') console.error(event.message)
    },
  })
  if (match.status === 'finished') {
    const winners = match.winners.map(name)
    console.log(winners.length ? winners.join(' and ') + (winners.length > 1 ? ' share victory.' : ' wins.') : 'Campaign ended without a winner.')
  }
  console.log('Replay:', await saveReplay(newReplayId(), match))
  if (match.status === 'failed') process.exitCode = 1
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
