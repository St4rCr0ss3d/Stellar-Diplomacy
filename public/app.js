import { createOrrery, surfaceGeometry } from './orrery.js'
import { planetBiome, terrainColors } from './terrain.js'
import { gatewayConnections, gatewayPairs, regionCenter, surfaceIcon } from './surface-markers.js'

const $ = id => document.getElementById(id)
const svgNS = 'http://www.w3.org/2000/svg'
const cellKey = (bodyId, q, r) => JSON.stringify([bodyId, q, r])
const siteKey = ({ bodyId, q, r }) => cellKey(bodyId, q, r)
const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]
const corners = directions.map((_, index) => {
  const angle = (index * 60 - 30) * Math.PI / 180
  return [Math.cos(angle), Math.sin(angle)]
})
const form = $('campaign-form')
const compactMap = matchMedia('(max-width: 680px)')
let setup
let match
let replay
let preview
let previewKey
let showingPreview = false
let worldId
let regionId
let position = null
let busy = false
let pollTimer
let listedReplays = []
let view = 'orbit'
let flying = false
let queuedVisit
let audio
let soundEnabled = false
const factionNames = []

const orrery = createOrrery({
  canvas: $('orrery'), targets: $('planet-targets'), surface: $('surface-scene'),
  onPlanet: id => visitPlanet(id), onLock: () => { setView('surface'); playLock() },
})

function node(tag, text, className) {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  if (className) element.className = className
  return element
}

function svg(tag, attributes, text) {
  const element = document.createElementNS(svgNS, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  if (text !== undefined) element.textContent = text
  return element
}

for (const type of ['metro', 'starport', 'gateway']) {
  const icon = svg('svg', { class: 'legend-icon', viewBox: '-14 -14 28 28' })
  icon.append(surfaceIcon(svg, type, [0, 0], 1))
  $('legend-' + type).append(icon)
}

async function request(route, body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }
  const response = await fetch('/api' + route, options)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

function report(message = '') {
  $('error').hidden = !message
  $('error').textContent = message
}

function selectRegion(planet, region, focus = false) {
  if (view !== 'surface' || planet !== worldId || flying) {
    void visitPlanet(planet, region)
    return
  }
  worldId = planet
  regionId = region
  render()
  if (focus) $('hex-map').querySelector('.region-tiles[tabindex="0"]')?.focus({ preventScroll: true })
}

function setView(next) {
  if (view === next) return
  view = next
  $('workspace').dataset.view = next
  for (const panel of document.querySelectorAll('.sidebar > .surface-only, .sidebar > .orbit-only')) {
    panel.inert = panel.classList.contains(next === 'surface' ? 'orbit-only' : 'surface-only')
  }
  render()
}

async function visitPlanet(planet, region) {
  if (flying) {
    queuedVisit = { planet, region }
    return
  }
  if (view === 'surface' && planet === worldId) {
    if (region) selectRegion(planet, region)
    return
  }
  if (view === 'orbit' && !planet) return
  const departingWorld = worldId
  flying = true
  $('viewport').dataset.flying = ''
  $('surface-scene').inert = true
  try {
    if (view === 'surface') {
      setView('orbit')
      await orrery.flightTo(worldId, false)
    }
    if (planet) {
      worldId = planet
      regionId = region
      render()
      await orrery.flightTo(planet, true)
      setView('surface')
    }
  } finally {
    flying = false
    delete $('viewport').dataset.flying
    $('surface-scene').inert = view !== 'surface'
    if (queuedVisit) {
      const next = queuedVisit
      queuedVisit = undefined
      void visitPlanet(next.planet, next.region)
    } else {
      const returnTarget = [...$('planet-targets').children].find(target => target.dataset.planet === departingWorld)
      const focusTarget = view === 'surface' ? $('view-heading') : returnTarget ?? $('tilt')
      focusTarget.focus({ preventScroll: true })
    }
  }
}

function playLock() {
  if (!soundEnabled || audio?.state !== 'running') return
  const start = audio.currentTime
  const oscillator = audio.createOscillator()
  const level = audio.createGain()
  oscillator.type = 'sine'
  oscillator.frequency.setValueAtTime(104, start)
  oscillator.frequency.exponentialRampToValueAtTime(178, start + .18)
  level.gain.setValueAtTime(.001, start)
  level.gain.exponentialRampToValueAtTime(.095, start + .085)
  level.gain.exponentialRampToValueAtTime(.001, start + .36)
  oscillator.connect(level).connect(audio.destination)
  oscillator.start(start)
  oscillator.stop(start + .37)
}

function regionName(board, at) {
  const region = board.regions[at]
  if (!region) return at
  const planet = board.planets.find(planet => planet.id === region.planet)
  const body = planet.bodies?.find(body => body.id === region.bodyId)
  return region.name + ' · ' + (planet.bodies?.length > 1 ? body.name : planet.name)
}

function factionsOnBoard(board, seats) {
  return [...seats, ...board.planets.flatMap(planet => planet.natives ? [planet.natives] : [])]
}

function orderArrows(outcomes, board, planet, seats, centers) {
  const arrows = []
  const markers = svg('defs', {})
  for (const seat of seats) {
    const head = svg('marker', { id: 'arrow-' + seat.id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 6, markerHeight: 6, orient: 'auto' })
    head.append(svg('path', { d: 'M 0 0 L 8 4 L 0 8 L 2 4 Z', fill: seat.color }))
    markers.append(head)
  }
  for (const { unit, order, result } of outcomes) {
    if (order.action === 'hold') continue
    const start = board.regions[unit.at]
    const end = board.regions[order.to]
    if (start?.planet !== planet.id && end?.planet !== planet.id) continue
    const at = region => centers.get(region.id)
    const edge = ([x, y]) => {
      const span = Math.hypot(x - 350, y - 210) || 1
      return [x + (x - 350) * 52 / span, y + (y - 210) * 52 / span]
    }
    const localStart = start.planet === planet.id
    const localEnd = end.planet === planet.id
    const [x0, y0] = localStart ? at(start) : edge(at(end))
    const [x1, y1] = localEnd ? at(end) : edge(at(start))
    const d = Math.hypot(x1 - x0, y1 - y0)
    if (d < 1) continue
    const dx = (x1 - x0) / d
    const dy = (y1 - y0) / d
    const color = seats.find(seat => seat.id === unit.owner)?.color ?? '#e3eaf1'
    const startX = x0 + dx * 12
    const startY = y0 + dy * 12
    const endX = x1 - dx * 13
    const endY = y1 - dy * 13
    const path = 'M ' + startX + ' ' + startY + ' Q ' + ((x0 + x1) / 2 - dy * 13) + ' ' + ((y0 + y1) / 2 + dx * 13) + ' ' + endX + ' ' + endY
    arrows.push(svg('path', { d: path, stroke: '#071019', 'stroke-width': 5.4, fill: 'none' }))
    arrows.push(svg('path', {
      d: path, stroke: color, 'stroke-width': 2.3, fill: 'none', 'marker-end': 'url(#arrow-' + unit.owner + ')',
      'stroke-dasharray': order.action === 'support' ? '2 5' : result === 'advanced' ? 'none' : '6 4',
    }))
  }
  const group = svg('g', { class: 'orders-layer', 'aria-hidden': 'true' })
  group.append(markers, ...arrows)
  return group
}

function regionLabel(name, font, maxWidth, blocked) {
  const lines = ['']
  const estimateWidth = text => text.length * font * .57
  for (const word of name.split(/\s+/)) {
    const line = lines.at(-1)
    const next = line ? line + ' ' + word : word
    if (line && lines.length < 3 && estimateWidth(next) > maxWidth) lines.push(word)
    else lines[lines.length - 1] = next
  }
  const label = svg('text', {
    fill: blocked ? '#bcc9d7' : '#f1f5fb', stroke: '#101923', 'stroke-width': 2.7, 'paint-order': 'stroke',
    'stroke-linejoin': 'round', 'font-size': font, 'font-weight': 650, 'text-anchor': 'middle',
  })
  label.append(...lines.map((line, i) => svg('tspan', {
    x: 0, y: font * ((lines.length > 2 ? .65 : .88) + i * .96),
    ...(estimateWidth(line) > maxWidth ? { textLength: maxWidth, lengthAdjust: 'spacingAndGlyphs' } : {}),
  }, line)))
  return label
}

function regionInDirection(centers, id, axis, sign) {
  const origin = centers.get(id)
  let best = Infinity
  let next
  for (const [candidate, point] of centers) {
    const forward = (point[axis] - origin[axis]) * sign
    if (forward <= .5) continue
    const sideways = point[1 - axis] - origin[1 - axis]
    const distance = forward + sideways ** 2 / forward
    if (distance < best) {
      best = distance
      next = candidate
    }
  }
  return next
}

function fitSurfaceMap() {
  const map = $('hex-map')
  if (!compactMap.matches) {
    map.setAttribute('viewBox', '0 -14 700 448')
    return
  }
  const { x, y, width, height } = map.getBBox()
  if (width && height) map.setAttribute('viewBox', [x - 18, y - 18, width + 36, height + 36].join(' '))
}

function renderMap(state, planet, outcomes = []) {
  const { board, seats, owners, armies, won, fleet } = state
  const actors = factionsOnBoard(board, seats)
  const names = new Map(actors.map(seat => [seat.id, seat]))
  const units = new Map(armies.map(unit => [unit.at, unit]))
  const endpoints = gatewayPairs(board.gateways)
  const regions = [...new Set(planet.hexes.map(cell => cell.region))]
  const terrainAt = id => state.regionChanges?.[id]?.terrain ?? board.regions[id].terrain
  if (!regions.includes(regionId)) regionId = planet.surface[0]
  const { size, bodies, point } = surfaceGeometry(planet)
  const biome = planetBiome(planet, board.planets.indexOf(planet))
  const colorAt = terrainColors(planet, biome)
  const font = Math.max(7, Math.min(12, size * .34))
  const iconScale = size / 24
  const cells = new Map(planet.hexes.map(hex => [siteKey(hex), hex.region]))
  const map = $('hex-map')
  const restoreFocus = map.contains(document.activeElement)
  const hexesByRegion = Map.groupBy(planet.hexes, hex => hex.region)
  const center = hex => point(hex.q, hex.r, hex.bodyId)
  const centers = new Map([...hexesByRegion].map(([id, hexes]) => [id, regionCenter(hexes.map(center), size)]))
  const groups = new Map(regions.map(id => {
    const { name } = board.regions[id]
    const selected = id === regionId
    const group = svg('g', { class: 'region-tiles', 'data-region': id, role: 'button', tabindex: selected ? 0 : -1,
      'aria-label': name, 'aria-pressed': selected, 'aria-controls': 'region-inspector' })
    group.append(svg('title', {}, name))
    group.addEventListener('click', () => selectRegion(planet.id, id, true))
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        selectRegion(planet.id, id)
      }
      const direction = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, -1], ArrowDown: [1, 1] }[event.key]
      if (!direction) return
      event.preventDefault()
      const next = regionInDirection(centers, id, ...direction)
      if (next) selectRegion(planet.id, next)
    })
    return [id, group]
  }))
  const borders = []
  const selectedBorders = []
  const blockedColors = new Set()
  let blocked = 0
  for (const hex of planet.hexes) {
    const { q, r, bodyId, region: id } = hex
    const [x, y] = point(q, r, bodyId)
    const faction = names.get(owners[id])
    const selected = id === regionId
    const terrain = terrainAt(id)
    const fill = colorAt(hex, board.regions[id], terrain)
    if (terrain !== 'land') {
      blockedColors.add(fill)
      blocked++
    }
    const border = faction?.color ?? '#b0b9c4'
    const borderWidth = selected ? 3.7 : faction ? 2.7 : 2.05
    const vertices = corners.map(([a, b]) => [x + size * a, y + size * b])
    const points = vertices.map(vertex => vertex.join(',')).join(' ')
    groups.get(id).append(svg('polygon', { points, fill,
      stroke: '#0a121c', 'stroke-opacity': .52, 'stroke-width': .65, class: 'tile' }))
    if (terrain !== 'land') groups.get(id).append(svg('polygon', { points, fill: 'url(#blocked-hatch)',
      class: 'blocked-hatch', 'aria-hidden': 'true' }))
    for (const [edge, [dq, dr]] of directions.entries()) {
      const adjacent = cells.get(cellKey(bodyId, q + dq, r + dr))
      if (adjacent === id) continue
      const a = vertices[edge]
      const b = vertices[(edge + 1) % 6]
      // Put the two sides of a shared border just inside their respective regions.
      const inset = adjacent ? (borderWidth / 2 + .25) / (size * Math.sqrt(3) / 2) : 0
      const dx = (x - (a[0] + b[0]) / 2) * inset
      const dy = (y - (a[1] + b[1]) / 2) * inset
      const outlines = selected ? selectedBorders : borders
      outlines.push(svg('line', {
        x1: a[0] + dx, y1: a[1] + dy, x2: b[0] + dx, y2: b[1] + dy,
        stroke: border, 'stroke-width': borderWidth,
        'stroke-opacity': selected || faction ? 1 : .88, 'stroke-linecap': 'round',
      }))
    }
  }
  const labels = svg('g', { class: 'region-labels', 'aria-hidden': 'true' })
  const markers = svg('g', { class: 'surface-icons', 'aria-hidden': 'true' })
  const armyMarkers = svg('g', { class: 'surface-armies', 'aria-hidden': 'true' })
  const gatewaySites = new Map()
  for (const id of regions) {
    const place = board.regions[id]
    const hexes = hexesByRegion.get(id)
    const unit = units.get(id)
    const anchor = { ...place.anchor, bodyId: place.bodyId }
    const pairs = endpoints.get(id) ?? []
    const features = ['metro', 'starport', 'gateway'].filter(type => type === 'gateway' ? pairs.length : place[type])
    const occupied = new Set()
    for (const type of features) {
      const placed = hexes.filter(hex => hex.resource === type)
      for (const site of placed.length ? placed : [anchor]) {
        const key = siteKey(site)
        const shared = occupied.has(key)
        const [x, y] = center(site)
        const endpoint = type === 'gateway' ? pairs.find(pair => pair.index === site.gatewayPair) ?? pairs[0] : undefined
        markers.append(surfaceIcon(svg, type, shared ? [x - size * .45, y - size * .34] : [x, y],
          shared ? iconScale * .64 : iconScale, endpoint))
        if (endpoint) gatewaySites.set(endpoint, site)
        occupied.add(key)
      }
    }
    if (place.special) {
      const site = { ...place.special, bodyId: place.bodyId }
      const key = siteKey(site)
      const shared = occupied.has(key)
      const [x, y] = center(site)
      const spice = state.regionChanges?.[id]?.spiceStarports
      markers.append(surfaceIcon(svg, spice ? 'starport' : 'special', shared ? [x - size * .46, y + size * .31] : [x, y],
        shared ? iconScale * .61 : iconScale, { count: spice }))
      occupied.add(key)
    }
    const [cx, cy] = centers.get(id)
    if (unit) armyMarkers.append(svg('path', {
      d: 'M -9 0 L -7 -3 H -4 V -6 H 3 V -4 H 10 V -2 H 4 V 0 H 8 L 9 4 L 6 6 H -7 L -9 4 Z',
      fill: names.get(unit.owner).color, stroke: '#07111b', 'stroke-width': 1.6, 'stroke-linejoin': 'round',
      transform: 'translate(' + cx + ' ' + cy + ') scale(' + iconScale * 1.15 + ')', 'data-region': id,
    }))
    const distance = hex => {
      const [x, y] = center(hex)
      return (x - cx) ** 2 + (y - cy) ** 2
    }
    const clear = hexes.filter(hex => !occupied.has(siteKey(hex)) && (!unit || distance(hex) >= size ** 2))
    const labelHex = (clear.length ? clear : hexes).reduce((closest, hex) => distance(hex) < distance(closest) ? hex : closest)
    const [x, y] = unit && !clear.length ? [cx, cy] : center(labelHex)
    const label = regionLabel(place.name, font, size * 1.57, terrainAt(id) !== 'land')
    label.setAttribute('transform', 'translate(' + x + ' ' + (y + (clear.length ? -font * .82 : size * .43)) + ')')
    labels.append(label)
  }
  const defs = svg('defs', {})
  const hatch = svg('pattern', { id: 'blocked-hatch', patternUnits: 'userSpaceOnUse', width: 9, height: 9 })
  hatch.append(svg('path', { d: 'M-1 1L1-1M0 9L9 0M8 10L10 8', fill: 'none', stroke: '#e2e8f0',
    'stroke-opacity': .26, 'stroke-width': 1.15 }))
  defs.append(hatch)
  const bodyLabels = [...bodies.values()].flatMap(body => renderMapBody(defs, body, size))
  map.replaceChildren(defs, ...bodyLabels, ...groups.values(), svgBorderGroup(borders, 'region-borders'),
    svgBorderGroup(selectedBorders, 'glowing-borders'), gatewayConnections(svg, board, planet, endpoints, gatewaySites, point, won),
    orderArrows(outcomes, board, planet, actors, centers), labels, markers, armyMarkers)
  if (compactMap.matches) fitSurfaceMap()
  if (restoreFocus) groups.get(regionId)?.focus({ preventScroll: true })
  $('blocked-terrain').hidden = blockedColors.size === 0
  $('blocked-colors').replaceChildren(...[...blockedColors].map(color => {
    const swatch = node('b', undefined, 'terrain-symbol')
    swatch.style.backgroundColor = color
    return swatch
  }))

  const winner = names.get(won[planet.id])
  const metros = planet.surface.filter(id => board.regions[id].metro).length
  const gateways = planet.surface.reduce((sum, id) => sum + (endpoints.get(id)?.length ?? 0), 0)
  $('world-info').textContent = winner ? 'Secured by ' + winner.name
    : biome + ' · ' + planet.surface.filter(id => terrainAt(id) === 'land').length + ' regions · ' + metros + ' metropolises · ' + gateways + ' gateways · '
      + Math.round(100 * blocked / planet.hexes.length) + '% blocked'
  const effects = planet.effects ?? []
  $('planet-effects').hidden = effects.length === 0
  $('planet-effect-list').replaceChildren(...effects.map(({ label, note }) => {
    const rule = node('div', undefined, 'region-rule')
    rule.append(node('strong', label))
    if (note) rule.append(node('p', note))
    return rule
  }))
  const ships = fleet.filter(ship => ship.planet === planet.id && !ship.landed)
  $('orbital').hidden = !ships.length
  $('orbital').replaceChildren(node('b', 'Orbital fleet'), ...ships.map(ship => {
    const tag = node('span', ship.id + (ship.mission ? ' · ' + ship.mission : '')
      + (ship.originalOwner ? ' · spore-affected' : ''), 'fleet-tag')
    tag.style.setProperty('--ship', names.get(ship.owner).color)
    if (ship.originalOwner) tag.title = 'Original faction · ' + names.get(ship.originalOwner).name
    return tag
  }))

  const place = board.regions[regionId]
  const unit = units.get(regionId)
  $('region-title').textContent = place.name
  const terrain = terrainAt(regionId)
  const owner = names.get(owners[regionId])
  const ownerLabel = $('region-owner')
  ownerLabel.textContent = terrain === 'land' ? owner?.name ?? 'Unclaimed' : 'Impassable ' + terrain
  ownerLabel.style.setProperty('--region-accent', owner?.color ?? '#b7c3ce')
  const facts = []
  if (place.metro) facts.push(node('p', 'Metropolis · one local army supply'))
  if (place.starport) {
    const ports = place.starportCount ?? 1
    facts.push(node('p', ports === 1 ? 'Starport · one fleet slot' : ports + ' starports · ' + ports + ' fleet slots'))
  }
  const spice = state.regionChanges?.[regionId]?.spiceStarports
  if (spice) facts.push(node('p', spice + ' spice starports · ' + spice + ' fleet slots'))
  if (place.special) {
    const rule = node('div', undefined, 'region-rule')
    rule.append(node('strong', place.special.label))
    if (place.special.note) rule.append(node('p', place.special.note))
    const hold = state.throneHolds?.[regionId]
    if (hold) rule.append(node('p', `${names.get(hold.owner)?.name} · ${hold.turnsHeld}/${hold.turnsRequired} turns held`))
    facts.push(rule)
  }
  if (place.special?.type === 'nativeHub') {
    const supply = planet.natives.hubs.filter(at => owners[at] === planet.natives.id).length
    facts.push(node('p', 'Native army supply · ' + supply + ' from controlled Hubs. This region is optional for planetary victory.'))
  }
  if (unit) facts.push(node('p', unit.id + ' · ' + names.get(unit.owner).name + (unit.temporary ? ' · temporary army' : '')))
  if (unit?.originalOwner) facts.push(node('p', 'Spore-affected army · Original faction ' + names.get(unit.originalOwner).name))
  const pairs = endpoints.get(regionId) ?? []
  const neighbors = terrain === 'land' ? (board.ground[regionId] ?? []).filter(at =>
    !pairs.some(pair => pair.other === at) && board.regions[at].planet === planet.id && terrainAt(at) === 'land') : []
  if (neighbors.length) facts.push(node('p', 'Adjacent · ' + neighbors.map(at => board.regions[at].name).join(', ')))
  for (const { other, label } of pairs) {
    const destination = board.regions[other].planet
    const gateway = node('button', (won[planet.id] || won[destination] ? 'Closed gateway ' : 'Gateway ') + label + ' → ' + regionName(board, other), 'quiet gateway-action')
    gateway.type = 'button'
    gateway.addEventListener('click', () => selectRegion(destination, other, true))
    facts.push(gateway)
  }
  $('region-facts').replaceChildren(...facts)
}

function renderMapBody(defs, { name, x, y, radius }, size) {
  const label = svg('text', { x, y: y - (radius ? (1.5 * radius + 1.55) : 2.6) * size,
    'text-anchor': 'middle', 'font-size': 12, class: 'body-label' }, name + (radius ? '' : ' · gas giant'))
  if (radius) return [label]
  if (!defs.querySelector('#gas-light')) {
    const light = svg('radialGradient', { id: 'gas-light', cx: '34%', cy: '30%', r: '72%' })
    light.append(svg('stop', { offset: '0%', 'stop-color': '#afc9d4' }),
      svg('stop', { offset: '46%', 'stop-color': '#576d8d' }), svg('stop', { offset: '100%', 'stop-color': '#1f233b' }))
    defs.append(light)
  }
  return [svg('circle', { cx: x, cy: y, r: 1.7 * size, fill: 'url(#gas-light)', stroke: '#8498b5' }),
    svg('ellipse', { cx: x, cy: y, rx: 2.22 * size, ry: .55 * size, fill: 'none', stroke: '#cbbba0',
      'stroke-opacity': .65, 'stroke-width': 1.8, transform: 'rotate(-17 ' + x + ' ' + y + ')' }), label]
}

function svgBorderGroup(borders, className) {
  const group = svg('g', { class: className, 'aria-hidden': 'true' })
  group.append(...borders)
  return group
}

function logText(state, event, world) {
  const { board, seats } = state
  const actors = factionsOnBoard(board, seats)
  const name = id => actors.find(seat => seat.id === id)?.name ?? 'Unclaimed'
  const atWorld = at => !!world && board.regions[at]?.planet === world
  const place = at => regionName(board, at)
  const planetName = id => board.planets.find(planet => planet.id === id)?.name
  const worldRule = ['spiceBlow', 'sandworms', 'tide', 'spores', 'sporesCleared'].includes(event.type)
  if (event.planet && event.planet !== world && (world || !worldRule)) return []
  if (event.type === 'spiceBlow') return [place(event.at) + ' gained ' + event.added + ' spice starports']
  if (event.type === 'sandworms') return event.strikes.map(({ at, spiceStarports, lost }) =>
    'Sandworms neutralized ' + place(at) + (lost.length ? ' · ' + lost.length + ' armies lost' : '')
    + (spiceStarports ? ' · ' + spiceStarports + ' spice starports destroyed' : ''))
  if (event.type === 'tide') return [
    ...event.opened.map(at => place(at) + ' opened at low tide'),
    ...event.closed.map(at => place(at) + ' flooded' + (event.lost.some(unit => unit.at === at) ? ' · army lost' : '')),
  ]
  if (event.type === 'spores' || event.type === 'sporesCleared') return event.changes.map(({ id, from, to }) =>
    id + ' · ' + name(from) + ' → ' + name(to))
  if (event.type === 'decree') return [name(event.from) + ' · ' + event.message]
  if (event.type === 'openingClaim') return [name(event.seat) + ' started at ' + place(event.at) + ' · Preference ' + event.preference]
  if (event.type === 'sanctions') return event.sanctions.map(({ from, target, planet }) =>
    name(from) + ' barred ' + name(target) + ' from deploying starships to ' + planetName(planet))
  if (event.type === 'message') return [name(event.from) + ' → ' + (event.to === 'all' ? 'Everyone' : name(event.to)) + ' · ' + event.message]
  if (event.type === 'moves') return [
    ...event.outcomes.filter(({ unit, order }) => atWorld(unit.at) || atWorld(order.to))
      .map(({ unit, order, result, dislodged }) => unit.id + ' at ' + place(unit.at) + ' · ' + order.action
        + (order.unit ? ' ' + order.unit : '') + (order.to ? ' → ' + place(order.to) : '') + ' · ' + result + (dislodged ? ' · dislodged' : '')),
    ...(event.blockedOrbitalSupport ?? []).filter(({ at }) => atWorld(at))
      .map(({ unit, at }) => unit + ' lost orbital support at ' + place(at)),
  ]
  if (event.type === 'retreats') return event.outcomes.filter(({ unit, to }) => atWorld(unit.at) || atWorld(to))
    .map(({ unit, to, result }) => unit.id + ' · ' + result + (to ? ' → ' + place(to) : ''))
  if (event.type === 'settlement') return [
    ...event.captures.filter(capture => atWorld(capture.at)).map(capture => place(capture.at) + ' · ' + name(capture.previous) + ' → ' + name(capture.owner)),
    ...event.victories.filter(victory => !world || victory.planet === world)
      .map(victory => name(victory.winner) + ' secured ' + planetName(victory.planet) + '.'),
  ]
  if (event.type === 'deployments') {
    if (world) return event.ships.filter(ship => ship.planet === world)
      .map(ship => name(ship.owner) + ' assigned ' + ship.id + ' to ' + planetName(world))
    const groups = new Map()
    for (const { owner, planet } of event.ships) {
      const key = owner + '.' + planet
      const group = groups.get(key) ?? { owner, planet, count: 0 }
      group.count++
      groups.set(key, group)
    }
    return [...groups.values()].map(({ owner, planet, count }) =>
      name(owner) + ' · ' + count + (count === 1 ? ' ship' : ' ships') + ' · ' + (planetName(planet) ?? 'Reserve'))
  }
  if (event.type === 'missions') return [
    ...event.ships.filter(ship => ship.planet === world && ship.mission !== 'land')
      .map(ship => ship.id + ' · ' + ship.mission + ' · ' + (ship.mission === 'support' ? ship.target : place(ship.target))),
    ...(event.landings ?? []).filter(({ unit }) => atWorld(unit.at))
      .map(({ ship, unit }) => ship + ' landed at ' + place(unit.at) + ' as temporary army ' + unit.id),
    ...(event.bouncedLandings ?? []).filter(({ at }) => atWorld(at))
      .map(({ ship, at }) => ship + ' bounced on landing at ' + place(at) + ' and stayed in orbit'),
  ]
  if (event.type === 'landingsExpired') return event.units.filter(unit => atWorld(unit.at))
    .map(unit => unit.id + ' ended its landing deployment at ' + place(unit.at))
  if (event.type === 'fleet') return [
    ...event.added.map(ship => name(ship.owner) + ' gained ' + ship.id),
    ...event.removed.map(ship => name(ship.owner) + ' lost ' + ship.id + ' from its fleet cap'),
  ]
  if (event.type === 'supply') {
    const natives = board.planets.find(planet => planet.id === world)?.natives
    return [
      ...event.builds.filter(unit => world ? atWorld(unit.at) : event.turn === 0)
        .map(unit => name(unit.owner) + ' built ' + unit.id + ' at ' + place(unit.at)),
      ...(natives ? event.removed.filter(id => id.startsWith(natives.id + '-A'))
        .map(id => natives.name + ' disbanded ' + id + ' after a supply loss') : []),
    ]
  }
  if (event.type === 'fallback') {
    if (event.stage === 'imperialConference') return [name(event.seat) + ' passed discussion.']
    const action = event.stage === 'conference' ? ' passed'
      : event.stage === 'briefings' ? ' sent a standard briefing' : ' used the default decision'
    return [name(event.seat) + action + (event.reason ? ' after two invalid replies. ' + event.reason : '.')]
  }
  if (event.type === 'failed' || event.type === 'stopped') return [event.message]
  return []
}

function renderSanctions(state, events, year, through) {
  const rows = events.filter(event => event.type === 'sanctions' && event.seq <= through
    && (event.forYear === year || event.forYear === year + 1)).flatMap(event => {
    const period = 'Year ' + event.forYear + (event.forYear === year ? ' · Active' : ' · Next year')
    return logText(state, event).map(text => {
      const row = node('article', undefined, 'dispatch')
      row.append(node('b', period), node('p', text))
      return row
    })
  })
  $('sanctions-panel').hidden = rows.length === 0
  $('sanctions').replaceChildren(...rows)
}

function render() {
  const source = replay ?? (showingPreview ? preview : match ?? preview)
  if (!source) return
  const frames = source.events.filter(event => event.snapshot)
  const frame = position === null ? null : frames[Math.min(position, frames.length - 1)]
  const state = frame ? { ...source, ...frame.snapshot } : source
  const { board, seats, owners } = state
  const onSurface = view === 'surface'
  const year = frame?.year ?? source.year
  const turn = frame?.turn ?? source.turn
  const date = 'Year ' + year + (turn ? ' · Turn ' + turn + ' of 4' : '')
  const visibleEvents = source.events.filter(event => event.year === year && (!frame || event.seq <= frame.seq))
  const orders = visibleEvents.findLast(event => event.type === 'moves' && event.turn === turn)?.outcomes
  const name = id => seats.find(seat => seat.id === id)?.name ?? id
  const planet = board.planets.find(world => world.id === worldId) ?? board.planets[0]
  worldId = planet.id
  $('perspective').textContent = onSurface ? 'Admiral’s view' : 'Emperor’s view'
  $('view-heading').textContent = onSurface ? planet.name : 'Orbital orrery'
  const description = onSurface && typeof planet.description === 'string' ? planet.description.trim() : ''
  $('planet-description').textContent = description
  $('planet-description').hidden = !description
  $('summary').textContent = onSurface ? date : board.planets.length + (board.planets.length === 1 ? ' planet' : ' planets')
    + ' · ' + board.gateways.length + (board.gateways.length === 1 ? ' gateway pair' : ' gateway pairs') + ' · Seed ' + board.seed
  $('orbital-year').textContent = 'Year ' + String(year).padStart(2, '0')
  orrery.update(state, year, factionsOnBoard(board, seats))
  const live = !!match && match.status === 'running'
  const beforeLaunch = source === preview
  const last = source.events.at(-1)
  const winners = source.winners.map(name)
  $('status').classList.toggle('waiting', beforeLaunch || !!replay || !live)
  $('status').textContent = beforeLaunch ? 'System preview' : frame ? 'Reviewing campaign'
    : winners.length ? winners.join(' and ') + (winners.length > 1 ? ' share victory' : ' wins')
      : source.status === 'finished' ? 'Complete · no winner'
        : last?.type === 'decision' && source.status === 'running' ? name(last.seat) + ' · ' + source.phase : source.phase
  $('setup-panel').hidden = live
  $('stop').hidden = !live
  $('scores').replaceChildren(...seats.map(seat => {
    const score = node('div', undefined, 'campaign-score')
    const title = node('strong')
    const dot = node('i', undefined, 'dot')
    dot.style.setProperty('--dot', seat.color)
    title.append(dot, document.createTextNode(seat.name))
    let metros = 0
    let ports = 0
    for (const [at, owner] of Object.entries(owners)) {
      if (owner !== seat.id) continue
      const region = board.regions[at]
      if (region.metro) metros++
      ports += (region.starportCount ?? Number(!!region.starport)) + (state.regionChanges?.[at]?.spiceStarports ?? 0)
    }
    score.append(title, node('small', `${metros} ${metros === 1 ? 'metropolis' : 'metropolises'} | ${ports} ${ports === 1 ? 'starport' : 'starports'}`))
    return score
  }))
  if (onSurface || flying) renderMap(state, planet, orders)
  renderSanctions(state, source.events, year, frame?.seq ?? Infinity)
  const dispatches = visibleEvents.filter(event => event.type === 'message' && event.planet === worldId).slice(-8).reverse()
  $('diplomacy-world').textContent = planet.name + ' · Year ' + year
  $('dispatches').replaceChildren(...(dispatches.length ? dispatches.map(event => {
    const row = node('article', undefined, 'dispatch')
    const recipient = event.to === 'all' ? 'Public' : name(event.to)
    row.append(node('b', name(event.from) + ' → ' + recipient), node('p', event.message))
    return row
  }) : [node('p', 'No local dispatches yet.', 'empty')]))
  $('playback').hidden = frames.length < 2
  $('playback-period').textContent = date
  $('frames').setAttribute('aria-valuetext', date)
  $('frames').max = Math.max(0, frames.length - 1)
  $('frames').value = position ?? Math.max(0, frames.length - 1)
  $('latest').hidden = position === null
  $('log-title').textContent = onSurface ? 'Tactical timeline' : 'Campaign log'
  $('log-year').textContent = beforeLaunch ? 'Awaiting launch' : date + (replay ? ' · Replay' : '')
  const labels = { decree: 'Public decree', openingClaim: 'Starting claim',
    deployments: 'Fleet assignments', spiceBlow: 'Spice blow', sandworms: 'Turn 4 · Sandworms', tide: 'Tide change',
    spores: 'Turn 2 · Hallucinogenic spores', sporesCleared: 'Turn 4 · Spores wear off' }
  const lines = visibleEvents
    .flatMap(event => {
      const period = event.type === 'supply' && event.turn === 0 ? 'Year-start replenishment'
        : event.season && event.turn ? 'Turn ' + event.turn + ' · ' + event.season : 'Strategy'
      const fallbackPhase = event.type === 'fallback' ? event.phase
        ?? ({ imperialConference: 'Imperial deliberations', briefings: 'Admiral briefings' }[event.stage]) : undefined
      const sanctionLabel = event.type === 'sanctions' ? 'Sanctions · Year ' + event.forYear : undefined
      const label = fallbackPhase ?? sanctionLabel ?? labels[event.type] ?? (event.round
        ? (event.planet ? period : 'Imperial deliberations') + ' · Round ' + event.round : period)
      return logText(state, event, onSurface ? worldId : undefined).map(text => ({ text, label }))
    })
  $('events').replaceChildren(...(lines.length ? lines.map(({ text, label }) => {
    const row = node('div', undefined, 'campaign-entry')
    row.append(node('b', label), node('span', text))
    return row
  }) : [node('p', onSurface ? 'No events for this planet yet.' : 'No system events yet.', 'empty')]))
}

function selectedCustomPlanets() {
  return [...$('custom-choices').querySelectorAll('input:checked')].map(input => input.value)
}

function updateSeats() {
  const models = $('mode').value === 'models'
  const seatPicker = $('seats')
  const limit = models ? setup.configured.length : setup.factionNames.length
  const count = Math.min(Number(seatPicker.value), limit)
  for (const option of seatPicker.options) option.disabled = Number(option.value) > limit
  seatPicker.value = count
  const customCount = selectedCustomPlanets().length
  const minimum = Math.max(1, customCount)
  $('planets').min = minimum
  $('planets').placeholder = 'Default ' + Math.max(count, customCount)
  if ($('planets').value && Number($('planets').value) < minimum) $('planets').value = minimum
  const generated = Math.max(minimum, Math.min(8, Math.floor(Number($('planets').value)) || Math.max(count, customCount))) - customCount
  const maxPairs = generated === 2 ? 2 : Math.min(generated * (generated - 1) / 2, Math.floor(3 * generated / 2))
  const gatewayInput = $('gateways')
  const previous = Number(gatewayInput.value)
  gatewayInput.replaceChildren(new Option('Off', '0'))
  for (let pairs = 2; pairs <= maxPairs; pairs++) gatewayInput.add(new Option(String(pairs), String(pairs)))
  gatewayInput.value = String(previous <= maxPairs ? previous : maxPairs)
  $('players').textContent = models ? setup.configured.slice(0, count).map(seat => seat.player).join(' · ')
    + (limit < setup.factionNames.length ? ' · ' + limit + ' configured' : '') : 'Runs offline with the built-in captains.'
  $('names').replaceChildren(...setup.factionNames.slice(0, count).map((name, index) => {
    const label = node('label', 'Faction ' + (index + 1))
    const input = node('input')
    input.maxLength = 36
    input.placeholder = name
    input.value = factionNames[index] ?? ''
    input.addEventListener('input', () => { factionNames[index] = input.value })
    label.append(input)
    return label
  }))
}

function replayOptions(ids) {
  listedReplays = ids
  const select = $('replay')
  const previous = select.value
  select.replaceChildren(new Option('Saved campaigns', ''), ...ids.map(id => new Option(id, id)))
  if ([...select.options].some(option => option.value === previous)) select.value = previous
}

function campaignOptions() {
  const seed = $('seed').value.trim()
  const customPlanets = selectedCustomPlanets()
  const seats = Number($('seats').value)
  return {
    mode: $('mode').value, seats, planets: Number($('planets').value) || Math.max(seats, customPlanets.length),
    customPlanets,
    gateways: Number($('gateways').value), obstaclePercent: Number($('obstacles').value),
    maxYears: Number($('years').value), diplomacy: $('diplomacy').checked,
    factionNames: Array.from({ length: seats }, (_, index) => factionNames[index] ?? ''),
    ...(seed ? { seed } : {}),
  }
}

async function poll() {
  clearTimeout(pollTimer)
  try {
    if (!busy) {
      const previous = match
      const lastSequence = previous?.events.at(-1)?.seq ?? 0
      const update = await request('/match?' + new URLSearchParams({ id: previous?.id ?? '', after: lastSequence }))
      if (match !== previous) return
      if (!update) match = undefined
      else if (previous?.id === update.id) match = { ...update, events: [...previous.events, ...update.events] }
      else match = update
      if (match && match.status !== 'running' && !match.saveError && !listedReplays.includes(match.id)) {
        replayOptions((await request('/setup')).replays)
      }
      if (match?.saveError) report(match.saveError)
      if (!replay && !showingPreview && (update?.events.length || previous?.status !== match?.status)) render()
    }
  } catch (error) {
    report(error.message)
  } finally {
    pollTimer = setTimeout(poll, 1100)
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  busy = true
  report()
  $('preview').disabled = $('launch').disabled = true
  try {
    const options = campaignOptions()
    const key = JSON.stringify(options)
    if (event.submitter === $('preview')) {
      preview = await request('/preview', options)
      previewKey = key
      showingPreview = true
    } else {
      if (key === previewKey) options.seed = preview.board.seed
      match = await request('/match', options)
      showingPreview = false
    }
    replay = undefined
    position = null
    $('replay').value = ''
    render()
  } catch (error) {
    report(error.message)
  } finally {
    busy = false
    $('preview').disabled = $('launch').disabled = false
  }
})
$('stop').addEventListener('click', async () => {
  try { await request('/stop', { id: match.id }) } catch (error) { report(error.message) }
})
$('replay').addEventListener('change', async event => {
  try {
    replay = event.target.value ? await request('/replays/' + event.target.value) : undefined
    showingPreview = false
    position = null
    render()
  } catch (error) { report(error.message) }
})
$('frames').addEventListener('input', event => { position = Number(event.target.value); render() })
$('latest').addEventListener('click', () => { position = null; render() })
$('tilt').addEventListener('input', event => {
  const angle = Number(event.target.value)
  $('tilt-angle').value = angle + '°'
  event.target.setAttribute('aria-valuetext', angle + ' degrees')
  orrery.setTilt(angle)
})
$('back-to-system').addEventListener('click', () => visitPlanet(null))
compactMap.addEventListener('change', fitSurfaceMap)
$('sound').addEventListener('click', async event => {
  const audioButton = event.currentTarget
  const Audio = window.AudioContext ?? window.webkitAudioContext
  if (!Audio) {
    audioButton.disabled = true
    return
  }
  if (!soundEnabled) {
    audio ??= new Audio()
    await audio.resume().catch(() => {})
    soundEnabled = audio.state === 'running'
  } else soundEnabled = false
  audioButton.textContent = soundEnabled ? 'Sound on' : 'Sound off'
  audioButton.setAttribute('aria-pressed', soundEnabled)
})
$('rules').addEventListener('click', () => $('rulebook').showModal())
for (const id of ['mode', 'seats', 'planets']) $(id).addEventListener('change', updateSeats)
$('custom-choices').addEventListener('change', updateSeats)

try {
  setup = await request('/setup')
  preview = setup.preview
  if (setup.campaignDefaults?.planets !== undefined) $('planets').value = setup.campaignDefaults.planets
  $('custom-planets').hidden = !setup.customPlanets?.length
  $('custom-choices').replaceChildren(...(setup.customPlanets ?? []).map(planet => {
    const label = node('label', undefined, 'check-option')
    const input = node('input')
    input.type = 'checkbox'
    input.value = planet.id
    input.disabled = !!planet.invalid
    input.checked = !input.disabled && !!setup.campaignDefaults?.customPlanets?.includes(planet.id)
    const mapDetails = [planet.name, planet.biome, planet.maxStartingFactions && 'Up to ' + planet.maxStartingFactions + ' starts',
      planet.invalid && 'Invalid map'].filter(Boolean)
    label.append(input, document.createTextNode(mapDetails.join(' · ')))
    return label
  }))
  $('mode').options[1].disabled = !setup.configured
  if (setup.configured) $('mode').value = 'models'
  $('seats').value = setup.preview.seats.length
  updateSeats()
  replayOptions(setup.replays)
  render()
  void poll()
} catch (error) {
  report(error.message)
}
