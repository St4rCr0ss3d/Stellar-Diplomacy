const clamp = (n, low, high) => Math.min(high, Math.max(low, n))
const maxZoom = 4

// Keep all map layers in the same SVG coordinate system, including order targets.
export function createSurfaceZoom(map, plus, minus, fit) {
  const compact = matchMedia('(max-width: 680px)')
  const initial = { x: 0, y: -14, width: 700, height: 448 }
  let bounds = initial
  let zoom = 1
  let cx = 350
  let cy = 210
  let seed, planet
  const pointers = new Map()
  let moved = false

  function apply() {
    const width = bounds.width / zoom
    const height = bounds.height / zoom
    cx = clamp(cx, bounds.x + width / 2, bounds.x + bounds.width - width / 2)
    cy = clamp(cy, bounds.y + height / 2, bounds.y + bounds.height - height / 2)
    map.setAttribute('viewBox', [cx - width / 2, cy - height / 2, width, height].join(' '))
    map.toggleAttribute('data-zoomed', zoom > 1)
    plus.disabled = zoom >= maxZoom
    minus.disabled = zoom <= 1
    fit.textContent = Math.round(zoom * 100) + '%'
  }

  function reset() {
    pointers.clear()
    map.removeAttribute('data-panning')
    zoom = 1
    apply()
  }

  function update(nextSeed, nextPlanet) {
    const changed = seed !== nextSeed || planet !== nextPlanet
    seed = nextSeed
    planet = nextPlanet
    if (changed || zoom === 1) {
      bounds = initial
      if (compact.matches) {
        const { x, y, width, height } = map.getBBox()
        if (width && height) bounds = { x: x - 18, y: y - 18, width: width + 36, height: height + 36 }
      }
      if (changed) reset()
      else apply()
    }
  }
  compact.addEventListener('change', () => { reset(); update(seed, planet) })

  // Pin the world point under the cursor or pinch midpoint as the scale changes.
  function change(factor, from, to = from) {
    const next = clamp(zoom * factor, 1, maxZoom)
    if (from) {
      const inverse = map.getScreenCTM().inverse()
      const a = new DOMPoint(from.x, from.y).matrixTransform(inverse)
      const b = new DOMPoint(to.x, to.y).matrixTransform(inverse)
      cx = a.x - (b.x - cx) * zoom / next
      cy = a.y - (b.y - cy) * zoom / next
    }
    zoom = next
    apply()
  }
  plus.addEventListener('click', () => change(1.25))
  minus.addEventListener('click', () => change(.8))
  fit.addEventListener('click', reset)
  map.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === '0') reset()
    else if (['+', '=', '-'].includes(event.key)) change(event.key === '-' ? .8 : 1.25)
    else return
    event.preventDefault()
  })
  map.addEventListener('wheel', event => {
    if (!event.deltaY || (zoom === 1 && event.deltaY > 0 && !event.ctrlKey)) return
    event.preventDefault()
    const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 32)
    change(Math.exp(clamp(-delta * .0025, -.5, .5)), event)
  }, { passive: false })

  map.addEventListener('pointerdown', event => {
    if (!pointers.size) moved = false
    if (event.button !== 0 || event.target.closest('[data-order-unit]') || pointers.size >= 2) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  })
  window.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId)
    if (!previous) return
    const next = { x: event.clientX, y: event.clientY }
    const other = [...pointers.values()].find(p => p !== previous)
    if (!other && zoom === 1) {
      pointers.set(event.pointerId, next)
      return
    }
    if (!other && !moved && Math.hypot(next.x - previous.x, next.y - previous.y) < 5) return
    moved = true
    map.setPointerCapture(event.pointerId)
    map.setAttribute('data-panning', '')
    if (other) {
      const distance = p => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y))
      const midpoint = p => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 })
      change(distance(next) / distance(previous), midpoint(previous), midpoint(next))
    } else change(1, previous, next)
    pointers.set(event.pointerId, next)
  })
  function release(event) {
    pointers.delete(event.pointerId)
    if (!pointers.size) map.removeAttribute('data-panning')
  }
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', release)
  window.addEventListener('blur', () => { pointers.clear(); map.removeAttribute('data-panning') })
  map.addEventListener('click', event => {
    if (moved && event.detail) event.stopPropagation()
  }, true)
  map.addEventListener('focusin', event => {
    if (zoom === 1 || !event.target.matches(':focus-visible')) return
    const element = event.target.getBoundingClientRect()
    const viewport = map.getBoundingClientRect()
    if (element.left >= viewport.left && element.right <= viewport.right &&
      element.top >= viewport.top && element.bottom <= viewport.bottom) return
    const center = new DOMPoint(element.left + element.width / 2, element.top + element.height / 2)
      .matrixTransform(map.getScreenCTM().inverse())
    cx = center.x
    cy = center.y
    apply()
  })
  return { reset, update }
}
