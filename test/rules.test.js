import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveMoves, resolveRetreats } from '../lib/rules.js'
import { requestCliReply } from '../lib/providers.js'
import { campaignMessages } from '../lib/campaign-players.js'

const hold = { action: 'hold' }
const move = to => ({ action: 'move', to })
const support = (unit, to) => ({ action: 'support', unit, to })
const piece = (id, owner, at) => ({ id, owner, at, type: 'army' })

test('simultaneous movement handles rotations, swaps, losses and cut support', () => {
  const board = { ground: { A: ['B', 'C'], B: ['A', 'C'], C: ['A', 'B'], D: ['B', 'E'], E: ['D'] } }
  const a = piece('a', 'F1', 'A')
  const b = piece('b', 'F2', 'B')
  const c = piece('c', 'F3', 'C')
  const d = piece('d', 'F1', 'D')
  const e = piece('e', 'F3', 'E')
  const rotation = resolveMoves(board, [a, b, c], { a: move('B'), b: move('C'), c: move('A') })
  assert.deepEqual(rotation.units.map(unit => unit.at), ['B', 'C', 'A'])
  const swap = resolveMoves(board, [a, b], { a: move('B'), b: move('A') })
  assert.deepEqual(swap.units.map(unit => unit.at), ['A', 'B'])
  const battle = resolveMoves(board, [a, b, d], { a: move('B'), b: hold, d: support('a', 'B') })
  assert.equal(battle.units.find(unit => unit.id === 'a').at, 'B')
  assert.deepEqual(battle.retreats, [{ unit: b, options: ['C'] }])
  const cut = resolveMoves(board, [a, b, d, e], { a: move('B'), b: hold, d: support('a', 'B'), e: move('D') })
  assert.equal(cut.outcomes.find(outcome => outcome.unit.id === 'd').result, 'support cut')
  assert.equal(cut.units.find(unit => unit.id === 'a').at, 'A')
  const tie = resolveMoves(board, [a, d], { a: move('B'), d: move('B') })
  assert.deepEqual(tie.units, [a, d])
})

test('a bounced attack from the contested region leaves the attacker’s support intact', () => {
  const board = { ground: { West: ['Center'], Center: ['West', 'East', 'North'], East: ['Center'], North: ['Center'] } }
  const west = piece('west', 'F1', 'West')
  const center = piece('center', 'F2', 'Center')
  const east = piece('east', 'F3', 'East')
  const north = piece('north', 'F2', 'North')
  const units = [west, center, east, north]
  const orders = { west: move('Center'), center: move('East'), east: support('west', 'Center'), north: hold }

  const battle = resolveMoves(board, units, orders)
  assert.equal(battle.units.find(unit => unit.id === 'west').at, 'Center')
  assert.equal(battle.outcomes.find(outcome => outcome.unit.id === 'east').result, 'supported')
  assert.deepEqual(battle.retreats.map(entry => entry.unit.id), ['center'])

  const blockade = resolveMoves(board, units, { ...orders, center: hold, north: support('center', 'Center') })
  assert.deepEqual(blockade.units, units)
  assert.deepEqual(blockade.retreats, [])
})

test('a defender cuts protected support by dislodging the supporter, and outside attacks still cut it on a bounce', () => {
  const board = { ground: {
    West: ['Center'], Center: ['West', 'East', 'North'], East: ['Center', 'Backup'],
    North: ['Center'], Backup: ['East'],
  } }
  const units = [
    piece('west', 'F1', 'West'), piece('center', 'F2', 'Center'),
    piece('east', 'F3', 'East'), piece('north', 'F3', 'North'),
    piece('backup', 'F2', 'Backup'),
  ]
  const orders = {
    west: move('Center'), center: move('East'), east: support('west', 'Center'), north: move('Center'),
  }
  const dislodged = resolveMoves(board, units, { ...orders, backup: support('center', 'East') })
  assert.equal(dislodged.outcomes.find(outcome => outcome.unit.id === 'east').result, 'support cut')
  assert.deepEqual(dislodged.retreats.map(entry => entry.unit.id), ['east'])
  assert.equal(dislodged.units.find(unit => unit.id === 'center').at, 'East')
  assert.equal(dislodged.units.some(unit => unit.at === 'Center'), false)

  const bounced = resolveMoves(board, units, { ...orders, backup: move('East') })
  assert.equal(bounced.outcomes.find(outcome => outcome.unit.id === 'east').result, 'support cut')
  assert.deepEqual(bounced.units, units)
  assert.deepEqual(bounced.retreats, [])
})

test('armies retreating into the same region both disband', () => {
  const a = piece('a', 'F1', 'A')
  const b = piece('b', 'F2', 'B')
  const retreat = resolveRetreats([], [{ unit: a }, { unit: b }], { a: 'C', b: 'C' })
  assert.deepEqual(retreat.units, [])
  assert.ok(retreat.outcomes.every(outcome => outcome.result === 'retreat collision'))
})

test('elite strength breaks ordinary ties and stronghold bonuses require a hold order', () => {
  const board = { ground: { A: ['B'], B: ['A', 'C'], C: ['B'] }, regions: { B: { stronghold: true } } }
  const elite = { ...piece('elite', 'F1', 'A'), elite: true }
  const regular = piece('regular', 'F2', 'C')
  const defender = piece('defender', 'F2', 'B')
  const contest = resolveMoves(board, [elite, regular], { elite: move('B'), regular: move('B') })
  assert.equal(contest.outcomes[0].result, 'advanced')
  assert.equal(contest.outcomes[1].result, 'blocked')

  const siege = resolveMoves(board, [elite, defender], { elite: move('B'), defender: hold })
  assert.deepEqual(siege.retreats, [])
  const cut = resolveMoves(board, [elite, defender, regular], { elite: move('B'), defender: support('regular', 'C'), regular: hold })
  assert.deepEqual(cut.retreats.map(({ unit }) => unit.id), ['defender'])
  const defense = resolveMoves(board, [elite, defender], { elite: hold, defender: move('A') })
  assert.equal(defense.outcomes[1].result, 'blocked')
})

test('a flagship landing beats regular strength, ties an elite and loses to a supported advance', () => {
  const board = { ground: { A: ['B'], B: ['A', 'C'], C: ['B'] } }
  const army = piece('attacker', 'F1', 'A')
  const orders = { attacker: move('B') }
  const landings = new Map([['flagship', { to: 'B', flagship: true }], ['ordinary', { to: 'B' }]])
  assert.deepEqual([...resolveMoves(board, [army], orders, undefined, landings).landed], [['flagship', 'B']])
  const tie = resolveMoves(board, [{ ...army, elite: true }], orders, undefined, landings)
  assert.equal(tie.landed.size, 0)
  assert.equal(tie.outcomes[0].result, 'blocked')
  const supported = resolveMoves(board, [army, { ...piece('supporter', 'F1', 'C'), elite: true }],
    { ...orders, supporter: support(army.id, 'B') }, undefined, landings)
  assert.equal(supported.landed.size, 0)
  assert.equal(supported.outcomes[0].result, 'advanced')
})

test('elite ground support adds 1.5 to an advance or defense', () => {
  const board = { ground: { A: ['B'], B: ['A', 'C', 'D'], C: ['B'], D: ['B'] } }
  const units = [
    piece('attacker', 'F1', 'A'), piece('defender', 'F2', 'B'),
    { ...piece('wing', 'F1', 'C'), elite: true }, piece('guard', 'F2', 'D'),
  ]
  const orders = { attacker: move('B'), defender: hold, wing: support('attacker', 'B'), guard: support('defender', 'B') }
  const attack = resolveMoves(board, units, orders)
  assert.equal(attack.outcomes[0].result, 'advanced')
  assert.deepEqual(attack.retreats.map(({ unit }) => unit.id), ['defender'])

  const eliteGuard = units.map(unit => unit.id === 'guard' ? { ...unit, elite: true } : unit)
  const defense = resolveMoves(board, eliteGuard, orders)
  assert.equal(defense.outcomes[0].result, 'blocked')
  assert.deepEqual(defense.retreats, [])
})

test('Codex and Antigravity adapters pass the same seat prompt through their CLI formats', async () => {
  const expected = JSON.stringify({ to: null })
  const messages = campaignMessages({ stage: 'conference', seat: { id: 'F1', name: 'Alpha' },
    planetNotebook: { briefing: 'Plans for Alpha.' } })
  const signal = new AbortController().signal
  const codex = await requestCliReply({ provider: 'codex', name: 'Alpha', model: 'codex-fixture' }, messages,
    signal, async (_executable, args, { input }) => {
      assert.ok(args.includes('--ephemeral'))
      assert.ok(args.includes('codex-fixture'))
      assert.match(input, /Plans for Alpha/)
      return expected
    })
  const antigravity = await requestCliReply({ provider: 'antigravity', name: 'Alpha', model: 'agy-fixture' }, messages,
    signal, async (_executable, args, { input }) => {
      assert.ok(args.includes('stream-json'))
      assert.ok(args.includes('agy-fixture'))
      assert.match(JSON.parse(input).message.content, /Plans for Alpha/)
      return JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: expected } }) + '\n'
    })
  assert.equal(codex, expected)
  assert.equal(antigravity, expected)
})
