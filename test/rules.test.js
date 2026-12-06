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
