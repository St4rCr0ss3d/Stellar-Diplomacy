import test from 'node:test'
import assert from 'node:assert/strict'
import { createOrrery, fleetOrbit, surfaceGeometry } from '../public/orrery.js'

test('fleet icons circle their planet evenly and point along the orbit', () => {
  const fleet = [{ color: 'blue' }, { color: 'red', flagship: true }]
  const { rx, ry, ships } = fleetOrbit(fleet, 28, 0, 0)
  assert.ok(rx > ry && ry > 28)
  assert.deepEqual(ships[0].position, [rx, 0])
  assert.equal(ships[0].angle, Math.PI / 2)
  assert.equal(ships[1].position[0], -rx)
  assert.ok(ships[1].size > ships[0].size)
  const [first, second] = fleetOrbit(fleet, 28, 0, 3500).ships
  assert.equal(first.position[1], ry)
  assert.equal(second.position[1], -ry)
  assert.equal(first.angle, Math.PI)
  assert.deepEqual(fleetOrbit(fleet, 28, 0, 14000).ships, ships)
})

test('the tactical map fits two moons on opposite sides of their primary body', () => {
  const authored = [{ id: 'primary', radius: 7 }, { id: 'first', radius: 1 }, { id: 'second', radius: 3 }]
  const geometry = surfaceGeometry({ hexes: [], bodies: authored })
  const leftToRight = ['first', 'primary', 'second']
  const bounds = leftToRight.map(id => {
    const { radius, x, y } = geometry.bodies.get(id)
    const halfWidth = Math.sqrt(3) * (radius + .5) * geometry.size
    assert.deepEqual(geometry.point(0, 0, id), [x, y])
    return [x - halfWidth, x + halfWidth]
  })
  assert.ok(bounds[0][0] >= 0 && bounds[2][1] <= 700)
  assert.ok(bounds[0][1] < bounds[1][0] && bounds[1][1] < bounds[2][0])
  assert.deepEqual(authored.map(({ id }) => id), ['primary', 'first', 'second'])

  const singleMoon = surfaceGeometry({ hexes: [], bodies: authored.slice(0, 2) })
  assert.ok(singleMoon.bodies.get('primary').x < singleMoon.bodies.get('first').x)
})

test('resetting to orbit cancels an in-progress descent and releases its caller', async () => {
  let drawFrame
  let locks = 0
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} })
  globalThis.ResizeObserver = class { observe() {} }
  globalThis.devicePixelRatio = 1
  globalThis.requestAnimationFrame = draw => {
    drawFrame = draw
    return 1
  }
  const canvas = { getContext: () => ({}), getBoundingClientRect: () => ({ width: 0, height: 0 }) }
  const targets = { style: {} }
  const surface = { style: { setProperty() {} } }
  const shipCanvas = { getContext: () => ({ clearRect() {} }) }
  const orrery = createOrrery({ canvas, shipCanvas, targets, surface, onLock: () => locks++ })

  let settled = false
  void orrery.flightTo('P1', true).then(() => { settled = true })
  await orrery.flightTo('P1', false, { instant: true })
  drawFrame(performance.now() + 2000)
  assert.equal(settled, true)
  assert.equal(locks, 0)
  assert.equal(targets.inert, false)

  const next = orrery.flightTo('P2', true)
  drawFrame(performance.now() + 2000)
  await next
  assert.equal(locks, 1)
  assert.equal(targets.inert, true)
})
