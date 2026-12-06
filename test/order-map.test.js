import test from 'node:test'
import assert from 'node:assert/strict'
import { draftOrders, revealedOrders } from '../public/order-map.js'

test('human planning shows the latest revealed orders and clears them at year start', () => {
  const ally = { id: 'F1-A1', owner: 'F1', at: 'P1-1' }
  const rival = { id: 'F2-A1', owner: 'F2', at: 'P1-2' }
  const ship = { id: 'F2-S1', owner: 'F2', planet: 'P1', mission: 'support', target: rival.id }
  const turnOne = [
    { type: 'missions', turn: 1, ships: [ship] },
    { type: 'moves', turn: 1, outcomes: [
      { unit: ally, order: { action: 'move', to: 'P1-3' } },
      { unit: rival, order: { action: 'move', to: 'P1-4' } },
    ] },
  ]
  const visible = revealedOrders(turnOne, 2, true)
  assert.equal(visible.turn, 1)
  assert.deepEqual(visible.outcomes.map(({ unit, order }) => [unit.id, order.to]), [
    [ally.id, 'P1-3'], [rival.id, 'P1-4'], [ship.id, 'P1-4'],
  ])
  assert.deepEqual(revealedOrders(turnOne, 2, false).outcomes, [])
  assert.deepEqual(revealedOrders(turnOne, 0, true).outcomes, [])
  const turnTwo = { type: 'moves', turn: 2, outcomes: [{ unit: ally, order: { action: 'hold' } }] }
  assert.deepEqual(revealedOrders([...turnOne, turnTwo], 2, true), { turn: 2, outcomes: turnTwo.outcomes })
})

test('a draft starship support arrow follows a friendly army’s queued advance', () => {
  const army = { id: 'F1-A1', owner: 'F1', at: 'P1-1', kind: 'army', read: () => ({ order: { action: 'move', to: 'P1-3' } }) }
  const ship = { id: 'F1-S1', owner: 'F1', planet: 'P1', kind: 'ship', aim: 'P1-2', armies: new Map([[army.id, army]]),
    read: () => ({ order: { action: 'support', target: army.id } }) }
  const drafts = draftOrders([{ stage: 'orders', units: new Map([[army.id, army], [ship.id, ship]]) }])
  assert.deepEqual(drafts.map(({ unit, order }) => [unit.id, order.to]), [[army.id, 'P1-3'], [ship.id, 'P1-3']])
})
