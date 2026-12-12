import { createOrrery, surfaceGeometry } from './orrery.js'
import { planetBiome, terrainColors } from './terrain.js'
import { gatewayConnections, gatewayPairs, regionCenter, surfaceIcon } from './surface-markers.js'
import { showDecision } from './human-orders.js'
import { createMapOrders, draftOrders, revealedOrders } from './order-map.js'
import { campaignCue, createGameSound } from './game-sound.js'

const $ = id => document.getElementById(id)
const svgNS = 'http://www.w3.org/2000/svg'
const cellKey = (bodyId, q, r) => JSON.stringify([bodyId, q, r])
const siteKey = ({ bodyId, q, r }) => cellKey(bodyId, q, r)
const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]
const unitPaths = {
  army: 'M -9 0 L -7 -3 H -4 V -6 H 3 V -4 H 10 V -2 H 4 V 0 H 8 L 9 4 L 6 6 H -7 L -9 4 Z',
  walker: 'M -7 -4.7 Q -7.8 -8 -3.8 -8 L 2.3 -7.4 Q 4 -7.2 5.2 -5.9 L 7.4 -3.5 L 6.6 -2 H 10.3 V -.3 H 5.2 L 4.3 .5'
    + ' L 6.1 2.3 Q 7 3.3 6 4.3 L 4.9 5.3 L 7.1 7.4 H 8.7 L 10.2 8.4 V 9 H 5.7 L 2.4 6 Q 1.6 5.2 2.4 4.2 L 3.5 2.8 L .3 1.6'
    + ' L -1.6 4.8 Q -2 5.6 -3.1 5.6 L -5.8 5.4 L -7.3 7.5 L -5.5 8.4 V 9 H -8.9 L -10.3 8 L -8.2 4.4 Q -7.7 3.5 -6.8 3.5'
    + ' L -4.2 3.3 L -2.9 .7 L -5.7 -.2 L -7.5 .2 L -8.7 -.8 L -8.3 -2.3 L -6.6 -3.1 Z',
  ship: 'M 0 -10 L 3 -4 L 9 6 L 4 5 L 2 8 L 0 5 L -2 8 L -4 5 L -9 6 L -3 -4 Z',
  flagship: 'M0-11L4-4L8-7L11 7L6 5L4 9L0 6L-4 9L-6 5L-11 7L-8-7L-4-4ZM0-5L-2 1L0 3L2 1Z',
}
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
let listedReplays = []
let view = 'orbit'
let activeVisit
const sound = createGameSound()
let soundEnabled = false
let soundCursor
let screen = 'title'
let lobbySession
let lobbyState
let lobbyOverview = false
let seatId
let previousLocalSeat
let handoffSeat
let taskForms = new Map()
let clockOffset = 0
const factionNames = []

const orrery = createOrrery({
  canvas: $('orrery'), targets: $('planet-targets'), surface: $('surface-scene'),
  onPlanet: id => visitPlanet(id), onLock: () => { setView('surface'); sound.play('scan') },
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

function unitPath(kind, color) {
  return svg('path', { d: unitPaths[kind], fill: color, 'fill-rule': 'evenodd', stroke: '#07111b', 'stroke-width': 1.3, 'stroke-linejoin': 'round' })
}

function unitArt({ kind, color, elite, flagship, temporary }) {
  const body = unitPath(flagship ? 'flagship' : temporary ? 'walker' : kind, color)
  if (!elite) return [body]
  const star = svg('path', { class: 'elite-star', d: 'M0-17L1.4-14 4.8-13.6 2.3-11.3 2.9-8 0-9.7-2.9-8-2.3-11.3-4.8-13.6-1.4-14Z',
    fill: '#ffdc83', stroke: '#07111b', 'stroke-width': 1.15, 'stroke-linejoin': 'round' })
  if (temporary) star.setAttribute('transform', 'translate(0 -1.5)')
  return [body, star]
}

function unitGlyph(unit) {
  const top = unit.elite ? (unit.temporary ? -20 : -19) : -12
  const icon = svg('svg', { class: 'unit-glyph', viewBox: `-12 ${top} 24 ${12 - top}`, 'aria-hidden': 'true' })
  icon.append(...unitArt(unit))
  return icon
}

const mapOrders = createMapOrders({
  map: $('campaign-map'), dialog: $('map-order-dialog'), status: $('map-order-status'), ghost: $('map-order-ghost'),
  getUnits: () => $('lock-orders').disabled ? new Map() : activeMapUnits(), glyph: unitGlyph,
  onChange() {
    sound.play('order')
    render()
  },
})

function activeMapUnits() {
  if (screen !== 'game' || !seatId || replay || position !== null) return new Map()
  return [...taskForms.values()].find(task => view === 'surface' ? task.stage === 'orders' && task.planet === worldId
    : task.stage === 'deployment')?.units ?? new Map()
}

for (const type of ['metro', 'starport', 'gateway', 'weaponDepot', 'stronghold']) {
  const icon = svg('svg', { class: 'legend-icon', viewBox: '-14 -14 28 28' })
  icon.append(surfaceIcon(svg, type, [0, 0], 1))
  $('legend-' + type).append(icon)
}

async function request(route, body, token) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }
  if (token) options.headers = { ...options.headers, Authorization: 'Bearer ' + token }
  const response = await fetch('/api' + route, options)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

function report(message = '') {
  $('error').hidden = !message
  $('error').textContent = message
}

function showScreen(next) {
  if (screen === next) return
  mapOrders.reset()
  screen = next
  for (const [id, name] of [['title-screen', 'title'], ['lobby-screen', 'lobby'], ['handoff-screen', 'handoff'], ['workspace', 'game']]) {
    $(id).hidden = name !== next
  }
  $('game-topbar').hidden = next !== 'game'
  window.scrollTo(0, 0)
}

function lobbyRequest(action = '', body, query) {
  const suffix = query ? '?' + new URLSearchParams(query) : ''
  return request(`/lobbies/${lobbySession.code}${action ? '/' + action : ''}${suffix}`, body, lobbySession.token)
}

function clearPlayerView() {
  match = undefined
  replay = undefined
  position = null
  taskForms.clear()
  mapOrders.reset()
  orrery.setFleetMarkers()
  snapToView()
  for (const id of ['order-tasks', 'events', 'dispatches', 'hex-map', 'orbital']) $(id).replaceChildren()
  $('system-message-form').reset()
  $('system-recipient').replaceChildren()
  $('viewport').classList.add('view-cleared')
  report()
}

function returnToMainMenu({ discardLobby = false } = {}) {
  if (discardLobby) sessionStorage.removeItem('stellar-lobby')
  lobbySession = undefined
  lobbyState = undefined
  seatId = undefined
  soundCursor = undefined
  clearPlayerView()
  $('decision-panel').hidden = true
  $('replay').value = ''
  $('resume-lobby').hidden = !sessionStorage.getItem('stellar-lobby')
  showScreen('title')
  $('create-skirmish').focus({ preventScroll: true })
}

function snapToView(planet) {
  activeVisit = undefined
  delete $('viewport').dataset.flying
  if (planet) worldId = planet
  const onSurface = !!planet
  void orrery.flightTo(worldId, onSurface, { instant: true })
  $('surface-scene').inert = !onSurface
  setView(onSurface ? 'surface' : 'orbit')
}

function showMatch(tasksChanged = false) {
  showScreen('game')
  const source = replay ?? match
  if (source?.gameType === 'planet') {
    snapToView(source.board.planets[0].id)
  } else if ((view === 'surface' || activeVisit) && lobbyState?.tasks.length
    && (source?.conflict === 'emperor' || (tasksChanged && lobbyState.tasks[0].view.stage === 'deployment'))) {
    snapToView()
  }
  render()
  $('viewport').classList.remove('view-cleared')
}

function renderLobby() {
  const { code, status, host, seats, phase, conflict, seconds } = lobbyState
  showScreen('lobby')
  $('lobby-title').textContent = 'Lobby ' + code
  $('lobby-info').textContent = (conflict === 'emperor' ? 'Emperor' : 'Human Conflict') + ' · '
    + (seconds ? `${seconds}s after the first submission` : 'No order timer')
  $('lobby-roster').replaceChildren(...seats.map(seat => {
    const row = node('li')
    const marker = node('i', undefined, 'dot')
    marker.style.setProperty('--dot', seat.color)
    row.append(marker, node('strong', seat.name), node('span', seat.local ? 'Pass & play' : seat.ready ? 'Connected' : 'Open remote seat'))
    return row
  }))
  const addresses = setup?.lanAddresses ?? []
  $('lobby-address').hidden = !host || seats.every(seat => seat.local) || status !== 'waiting'
  $('lobby-address').textContent = setup?.publicUrl ? `Share ${setup.publicUrl} and the lobby code.`
    : addresses.length ? `LAN address ${addresses.join(' or ')}` : 'Start the host server with LAN access to invite remote seats.'
  $('lobby-status').textContent = status === 'waiting' ? (seats.every(seat => seat.ready) ? 'All seats are ready.' : 'Waiting for remote seats.')
    : status === 'closed' ? 'The host closed this lobby.' : phase ?? status
  const button = $('lobby-start')
  button.hidden = status === 'closed' || (status === 'waiting' && !host)
  button.disabled = status === 'waiting' && seats.some(seat => !seat.ready)
  button.textContent = status === 'waiting' ? 'Start skirmish' : 'Return to match'
  $('lobby-leave').textContent = status === 'finished' ? 'Main menu'
    : host && ['waiting', 'running'].includes(status) ? 'Close lobby' : 'Leave lobby'
}

function renderHandoff() {
  const { allowed, waiting, seats, status } = lobbyState
  handoffSeat = allowed.find(id => waiting.includes(id))
  if (!handoffSeat && status !== 'running') handoffSeat = previousLocalSeat ?? allowed[0]
  const name = seats.find(seat => seat.id === handoffSeat)?.name
  showScreen('handoff')
  $('handoff-title').textContent = status === 'running' ? 'Pass the device' : 'Skirmish complete'
  $('handoff-status').textContent = name && status === 'running' ? `Hand the device to ${name}.` : status === 'running' ? 'Waiting for the next decision.' : 'Open the results.'
  $('handoff-open').hidden = !name
  $('handoff-open').textContent = status === 'running' ? `Open ${name}’s view` : 'View results'
  $('handoff-leave').textContent = status === 'finished' ? 'Main menu' : 'Lobby'
}

function renderHumanDecisions() {
  if (!lobbyState || !seatId || !match) return
  const { tasks, seats, phase, status } = lobbyState
  const name = seats.find(seat => seat.id === seatId)?.name
  $('decision-panel').hidden = status !== 'running'
  $('decision-title').textContent = name
  $('decision-status').textContent = tasks.length ? phase : `Waiting · ${phase}`
  const changed = tasks.length !== taskForms.size || tasks.some(task => !taskForms.has(task.id))
  if (changed) {
    mapOrders.reset()
    taskForms = new Map(tasks.map(task => [task.id, showDecision(task, sendLobbyMessage)]))
    $('order-tasks').replaceChildren(...[...taskForms.values()].map(task => task.box))
  }
  for (const task of taskForms.values()) task.update(match.events)
  $('lock-orders').hidden = !tasks.length
  $('lock-orders').textContent = tasks[0]?.view.stage === 'briefings' ? 'Send briefings'
    : ['orders', 'deployment', 'sanction', 'retreats'].includes(tasks[0]?.view.stage) ? 'Lock orders' : 'Confirm decision'
  updateClock()
  return changed
}

function updateClock() {
  const deadline = lobbyState?.deadline
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - (Date.now() + clockOffset)) / 1000)) : null
  $('order-clock').textContent = seconds === null ? '' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

async function refreshLobby() {
  const session = lobbySession
  const activeSeat = seatId
  const lastSequence = activeSeat ? match?.events.at(-1)?.seq ?? 0 : 0
  const next = await lobbyRequest('', undefined, { ...(activeSeat ? { seat: activeSeat } : {}), after: lastSequence })
  if (lobbySession !== session || seatId !== activeSeat || screen === 'title') return
  const previous = lobbyState
  lobbyState = next
  clockOffset = next.now - Date.now()
  if (lobbyOverview || ['waiting', 'closed'].includes(next.status)) return renderLobby()
  if (!seatId && next.allowed.length === 1) {
    seatId = next.allowed[0]
    return refreshLobby()
  }
  if (seatId && next.allowed.length > 1 && next.status === 'running' && previous?.tasks.length
    && !next.tasks.some(task => previous.tasks.some(old => old.id === task.id))) {
    previousLocalSeat = seatId
    seatId = undefined
    clearPlayerView()
  }
  if (!seatId) return renderHandoff()
  if (!next.match) return
  const redraw = !match || next.match.events.length || match.phase !== next.match.phase || match.status !== next.match.status || screen !== 'game'
  match = { ...next.match, events: [...(match?.events ?? []), ...next.match.events] }
  const tasksChanged = renderHumanDecisions()
  if (redraw || tasksChanged) showMatch(tasksChanged)
  playGameUpdates('lobby:' + session.code, next.match.events)
}

async function enterLobby(session) {
  lobbySession = session
  sessionStorage.setItem('stellar-lobby', JSON.stringify(session))
  seatId = undefined
  lobbyState = undefined
  lobbyOverview = false
  previousLocalSeat = undefined
  soundCursor = undefined
  showingPreview = false
  clearPlayerView()
  showScreen('lobby')
  $('lobby-status').textContent = 'Connecting…'
  await refreshLobby()
}

async function sendLobbyMessage(task, to, message) {
  try {
    await lobbyRequest('message', { seat: seatId, task, to, message })
    report()
    return true
  } catch (error) {
    report(error.message)
    return false
  }
}

function selectRegion(planet, region, focus = false) {
  if (view !== 'surface' || planet !== worldId || activeVisit) {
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
  mapOrders.reset()
  view = next
  $('workspace').dataset.view = next
  for (const panel of document.querySelectorAll('.sidebar > .surface-only, .sidebar > .orbit-only')) {
    panel.inert = panel.classList.contains(next === 'surface' ? 'orbit-only' : 'surface-only')
  }
  render()
}

async function visitPlanet(planet, region) {
  if (!planet && (replay ?? match)?.gameType === 'planet' && !showingPreview) return
  if (activeVisit) {
    activeVisit.next = { planet, region }
    return
  }
  if (view === 'surface' && planet === worldId) {
    if (region) selectRegion(planet, region)
    return
  }
  if (view === 'orbit' && !planet) return
  mapOrders.reset()
  const departingWorld = worldId
  const visit = {}
  activeVisit = visit
  $('viewport').dataset.flying = ''
  $('surface-scene').inert = true
  try {
    if (view === 'surface') {
      setView('orbit')
      sound.play('lift')
      await orrery.flightTo(worldId, false)
    }
    if (activeVisit === visit && planet) {
      worldId = planet
      regionId = region
      render()
      await orrery.flightTo(planet, true)
      if (activeVisit === visit && view !== 'surface') {
        setView('surface')
        sound.play('scan')
      }
    }
  } finally {
    if (activeVisit === visit) {
      activeVisit = undefined
      delete $('viewport').dataset.flying
      $('surface-scene').inert = view !== 'surface'
      if (visit.next) {
        void visitPlanet(visit.next.planet, visit.next.region)
      } else {
        const returnTarget = [...$('planet-targets').children].find(target => target.dataset.planet === departingWorld)
        const focusTarget = view === 'surface' ? $('view-heading') : returnTarget ?? $('tilt')
        focusTarget.focus({ preventScroll: true })
      }
    }
  }
}

function playGameUpdates(key, events) {
  const last = events.at(-1)?.seq
  if (last === undefined) return
  const previous = soundCursor?.key === key ? soundCursor.seq : last
  soundCursor = { key, seq: Math.max(last, previous) }
  if (screen === 'game' && !replay && position === null && !showingPreview && last > previous) {
    sound.play(campaignCue(events.filter(event => event.seq > previous)))
  }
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

function orderArrows(outcomes, board, planet, seats, centers, draft = false) {
  const arrows = []
  const markers = svg('defs', {})
  const prefix = draft ? 'draft-arrow-' : 'arrow-'
  const orbital = outcomes.filter(({ unit, order }) => !unit.at && (unit.planet ?? board.regions[order.to]?.planet) === planet.id)
  const shipLine = Math.min(420, Math.max(...[...centers.values()].map(([, y]) => y)) + 38)
  for (const seat of seats) {
    const head = svg('marker', { id: prefix + seat.id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 6, markerHeight: 6, orient: 'auto' })
    head.append(svg('path', { d: 'M 0 0 L 8 4 L 0 8 L 2 4 Z', fill: seat.color }))
    markers.append(head)
  }
  for (const outcome of outcomes) {
    const { unit, order, result } = outcome
    if (order.action === 'hold') continue
    const start = board.regions[unit.at]
    const end = board.regions[order.to]
    const shipIndex = orbital.indexOf(outcome)
    if (shipIndex < 0 && start?.planet !== planet.id && end?.planet !== planet.id) continue
    const localStart = centers.get(start?.id)
    const localEnd = centers.get(end?.id)
    const orbitalSupportOrigin = shipIndex >= 0 && centers.get(unit.orbitFrom)
    if (!localStart && !localEnd && !orbitalSupportOrigin) continue
    const edge = ([x, y]) => {
      const span = Math.hypot(x - 350, y - 210) || 1
      return [x + (x - 350) * 52 / span, y + (y - 210) * 52 / span]
    }
    const [x0, y0] = shipIndex >= 0 ? [350 + (shipIndex - (orbital.length - 1) / 2) * Math.min(27, 580 / orbital.length), shipLine]
      : localStart ?? edge(localEnd)
    const [x1, y1] = localEnd ?? edge(localStart ?? orbitalSupportOrigin)
    const d = Math.hypot(x1 - x0, y1 - y0)
    if (d < 1) continue
    const dx = (x1 - x0) / d
    const dy = (y1 - y0) / d
    const color = seats.find(seat => seat.id === unit.owner)?.color ?? '#e3eaf1'
    const inset = Math.min(d * .32, 12)
    const startX = x0 + dx * inset
    const startY = y0 + dy * inset
    const endX = x1 - dx * inset
    const endY = y1 - dy * inset
    const path = 'M ' + startX + ' ' + startY + ' Q ' + ((x0 + x1) / 2 - dy * 13) + ' ' + ((y0 + y1) / 2 + dx * 13) + ' ' + endX + ' ' + endY
    const arrow = svg('g', { 'data-arrow-source': unit.id, 'data-arrow-action': order.action })
    arrow.append(svg('path', { d: path, stroke: '#071019', 'stroke-width': 5.4, fill: 'none' }), svg('path', {
      d: path, stroke: color, 'stroke-width': draft ? 3 : 2.3, fill: 'none',
      ...(seats.some(seat => seat.id === unit.owner) ? { 'marker-end': 'url(#' + prefix + unit.owner + ')' } : {}),
      'stroke-dasharray': order.action === 'support' ? '2 5' : draft || ['advanced', 'landed'].includes(result) ? 'none' : '6 4',
    }))
    if (shipIndex >= 0) {
      const origin = svg('g', { transform: `translate(${x0} ${y0}) scale(.85)` })
      origin.append(unitPath(unit.flagship ? 'flagship' : 'ship', color))
      arrow.append(origin)
    }
    arrows.push(arrow)
  }
  const group = svg('g', { class: `orders-layer ${draft ? 'draft-orders' : 'revealed-orders'}`, 'aria-hidden': 'true' })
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

function renderMap(state, planet, revealed, drafts, orderUnits) {
  const { board, seats, owners, armies, won } = state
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
  const armyMarkers = svg('g', { class: 'surface-armies' })
  const gatewaySites = new Map()
  for (const id of regions) {
    const place = board.regions[id]
    const hexes = hexesByRegion.get(id)
    const unit = units.get(id)
    const anchor = { ...place.anchor, bodyId: place.bodyId }
    const pairs = endpoints.get(id) ?? []
    const features = ['metro', 'starport', 'gateway', 'weaponDepot', 'stronghold'].filter(type => type === 'gateway' ? pairs.length : place[type])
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
    if (unit) {
      const canOrder = orderUnits.has(unit.id)
      const kind = unit.temporary ? 'walker' : 'army'
      const label = unit.elite ? 'Elite ' + kind : unit.temporary ? 'Walker' : 'Army'
      const marker = svg('g', { transform: `translate(${cx} ${cy}) scale(${iconScale * 1.15})`,
        'data-army-type': unit.elite ? 'elite' : 'regular', 'data-unit-icon': kind,
        ...(canOrder ? { 'data-order-unit': unit.id, 'data-region': id, role: 'button', tabindex: 0,
          'aria-label': `${label} at ${place.name}` } : { 'aria-hidden': 'true' }),
      })
      if (canOrder) marker.append(svg('circle', { r: 13, fill: 'transparent', class: 'army-order-hitbox' }))
      marker.append(...unitArt({ ...unit, kind: 'army', color: names.get(unit.owner)?.color ?? '#e3eaf1' }))
      armyMarkers.append(marker)
    }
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
  const history = orderArrows(revealed.outcomes, board, planet, actors, centers)
  const planned = orderArrows(drafts, board, planet, actors, centers, true)
  const hasHistory = history.children.length > 1
  const hasDraft = planned.children.length > 1
  $('revealed-key').textContent = hasHistory ? `Revealed · Turn ${revealed.turn}` : ''
  $('revealed-key').hidden = !hasHistory
  $('draft-key').hidden = !hasDraft
  $('revealed-key').parentElement.hidden = !hasHistory && !hasDraft
  map.replaceChildren(defs, ...bodyLabels, ...groups.values(), svgBorderGroup(borders, 'region-borders'),
    svgBorderGroup(selectedBorders, 'glowing-borders'), gatewayConnections(svg, board, planet, endpoints, gatewaySites, point, won),
    history, planned, labels, markers, armyMarkers)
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
  const place = board.regions[regionId]
  const unit = units.get(regionId)
  $('region-title').textContent = place.name
  const terrain = terrainAt(regionId)
  const owner = names.get(owners[regionId])
  const ownerLabel = $('region-owner')
  ownerLabel.textContent = terrain === 'land' ? owner?.name ?? 'Unclaimed' : 'Impassable ' + terrain
  ownerLabel.style.setProperty('--region-accent', owner?.color ?? '#b7c3ce')
  const facts = []
  if (effects.some(effect => effect.type === 'noOrbitalOperations' && effect.bodyId === place.bodyId)) {
    facts.push(node('p', 'Orbital landings and support are blocked on this body.'))
  }
  if (place.metro) facts.push(node('p', 'Metropolis · one local army supply'))
  if (place.starport) {
    const ports = place.starportCount ?? 1
    facts.push(node('p', ports === 1 ? 'Starport · one fleet slot' : ports + ' starports · ' + ports + ' fleet slots'))
  }
  if (place.weaponDepot) facts.push(node('p', 'Weapons depot · trains one random local army as an elite at year start.'))
  if (place.stronghold) facts.push(node('p', 'Stronghold · +0.5 defense for an army ordered to hold here.'))
  const spice = state.regionChanges?.[regionId]?.spiceStarports
  if (spice) facts.push(node('p', spice + ' spice starports · ' + spice + ' fleet slots'))
  if (place.special) {
    const rule = node('div', undefined, 'region-rule')
    rule.append(node('strong', place.special.label))
    const note = state.gameType === 'planet' && place.special.type === 'throne'
      ? 'The Throne counts toward the metropolis majority. Opening claims, starship landings, and orbital support cannot target it.'
      : place.special.note
    if (note) rule.append(node('p', note))
    const hold = state.throneHolds?.[regionId]
    if (hold) rule.append(node('p', `${names.get(hold.owner)?.name} · ${hold.turnsHeld}/${hold.turnsRequired} turns held`))
    facts.push(rule)
  }
  if (place.special?.type === 'nativeHub') {
    const supply = planet.natives.hubs.filter(at => owners[at] === planet.natives.id).length
    facts.push(node('p', 'Native army supply · ' + supply + ' from controlled Hubs. This region is optional for planetary victory.'))
  }
  if (unit) facts.push(node('p', [unit.id, names.get(unit.owner).name, unit.elite ? 'Elite · 1.5 strength' : '',
    unit.temporary ? 'Walker · expires at year end' : ''].filter(Boolean).join(' · ')))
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
    name(from) + ' barred ' + name(target) + ' from deploying regular starships to ' + planetName(planet))
  if (event.type === 'flagshipOrders') return event.factions.map(id => name(id) + ' commissioned a flagship for Year ' + event.forYear)
  if (event.type === 'flagshipSalvage') return event.awards.filter(({ planet }) => !world || planet === world)
    .map(({ owner, planet }) => `${name(owner)} restored a flagship at ${planetName(planet)} for Year ${event.forYear}.`)
  if (event.type === 'eliteTraining') return event.units.filter(unit => !world || atWorld(unit.at))
    .map(unit => name(unit.owner) + ' trained ' + unit.id + ' as an elite at ' + place(unit.at))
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
      .map(ship => name(ship.owner) + ' assigned ' + (ship.flagship ? 'flagship ' : '') + ship.id + ' to ' + planetName(world))
    const groups = new Map()
    for (const { owner, planet, flagship } of event.ships) {
      const key = owner + '.' + planet
      const group = groups.get(key) ?? { owner, planet, count: 0, flagships: 0 }
      group.count++
      if (flagship) group.flagships++
      groups.set(key, group)
    }
    return [...groups.values()].map(({ owner, planet, count, flagships }) =>
      name(owner) + ' · ' + count + (count === 1 ? ' ship' : ' ships') + (flagships ? ' including a flagship' : '') + ' · ' + (planetName(planet) ?? 'Reserve'))
  }
  if (event.type === 'missions') return [
    ...event.ships.filter(ship => ship.planet === world && ship.mission !== 'land')
      .map(ship => ship.id + ' · ' + ship.mission + ' · ' + (ship.mission === 'support' ? ship.target : place(ship.target))),
    ...(event.landings ?? []).filter(({ unit }) => atWorld(unit.at))
      .map(({ ship, unit }) => ship + ' landed at ' + place(unit.at) + ' as temporary ' + (unit.elite ? 'elite ' : 'army ') + unit.id),
    ...(event.bouncedLandings ?? []).filter(({ at }) => atWorld(at))
      .map(({ ship, at }) => ship + ' bounced on landing at ' + place(at) + ' and stayed in orbit'),
  ]
  if (event.type === 'landingsExpired') return event.units.filter(unit => atWorld(unit.at))
    .map(unit => unit.id + ' ended its landing deployment at ' + place(unit.at))
  if (event.type === 'fleet') return [
    ...event.added.map(ship => name(ship.owner) + ' gained ' + ship.id),
    ...event.removed.map(ship => ship.flagship ? name(ship.owner) + ' retired flagship ' + ship.id : name(ship.owner) + ' lost ' + ship.id + ' from its fleet cap'),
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
    if (event.reason === 'Order timer expired') return [name(event.seat) + ' ran out of time. Default orders applied.']
    if (event.stage === 'imperialConference') return [name(event.seat) + ' passed discussion.']
    const action = event.stage === 'conference' ? ' passed'
      : event.stage === 'briefings' ? ' sent a standard briefing' : ' used the default decision'
    return [name(event.seat) + action + (event.reason ? ' after two invalid replies. ' + event.reason : '.')]
  }
  if (event.type === 'failed' || event.type === 'stopped') return [event.message]
  return []
}

function renderImperialOrders(state, events, year) {
  const rows = events.flatMap(event => {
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

function renderDiplomacy(source, visibleEvents, planet, year, frame) {
  const systemwide = source.conflict === 'human'
  const panel = $('diplomacy-panel')
  panel.hidden = systemwide && (!source.diplomacy || source === preview)
  panel.classList.toggle('surface-only', !systemwide)
  panel.inert = panel.hidden || (!systemwide && view === 'orbit')
  $('diplomacy-title').textContent = systemwide ? 'System diplomacy' : 'Local diplomacy'
  $('diplomacy-world').textContent = (systemwide ? '' : planet.name + ' · ') + 'Year ' + year

  const composing = systemwide && !panel.hidden && seatId && lobbySession && !replay && !frame && source.status === 'running'
  $('system-message-form').hidden = !composing
  const recipient = $('system-recipient')
  if (composing && !recipient.options.length) {
    recipient.replaceChildren(new Option('Public broadcast', 'all'), ...source.seats.filter(seat => seat.id !== seatId)
      .map(seat => new Option('Private to ' + seat.name, seat.id)))
  }

  const dispatches = (systemwide ? source.events : visibleEvents).filter(event => event.type === 'message'
    && (systemwide ? !event.planet && (!frame || event.seq <= frame.seq) : event.planet === planet.id))
    .slice(systemwide ? -16 : -8).reverse()
  const list = $('dispatches')
  const name = id => source.seats.find(seat => seat.id === id)?.name ?? id
  const entries = dispatches.map(event => [[name(event.from), event.to === 'all' ? 'Public' : name(event.to)].join(' → '), event.message])
  const key = JSON.stringify([systemwide, entries])
  if (list.dataset.content === key && list.firstChild) return
  list.dataset.content = key
  list.replaceChildren(...(entries.length ? entries.map(([address, message]) => {
    const row = node('article', undefined, 'dispatch')
    row.append(node('b', address), node('p', message))
    return row
  }) : [node('p', systemwide ? 'No system dispatches yet.' : 'No local dispatches yet.', 'empty')]))
}

function renderFleetTray(state, planet, onSurface, orderUnits) {
  const bar = $('orbital')
  const assigning = !onSurface && orderUnits.size > 0
  const assignments = assigning ? Map.groupBy(orderUnits.values(), unit => unit.read().planet) : new Map()
  const markers = new Map()
  for (const [world, units] of assignments) {
    if (!world) continue
    const group = node('span', undefined, 'planet-fleet-group')
    for (const [flagship, ships] of Map.groupBy(units, unit => unit.flagship)) {
      const [unit] = ships
      const marker = node('button', undefined, 'fleet-tag planet-fleet-marker')
      marker.type = 'button'
      marker.dataset.orderUnit = unit.id
      marker.dataset.orderTarget = world
      const count = ships.length
      const kind = flagship ? 'flagship' : 'starship'
      const description = `${unit.read().label} · ${count} assigned ${kind}${count === 1 ? '' : 's'}`
      marker.setAttribute('aria-label', description)
      marker.title = `${description} · Drag to move one`
      marker.append(unitGlyph(unit))
      if (count > 1) marker.append(node('span', '×' + count, 'fleet-count'))
      group.append(marker)
    }
    markers.set(world, group)
  }
  orrery.setFleetMarkers(markers)
  const ships = onSurface ? state.fleet.filter(ship => ship.planet === planet.id && !ship.landed)
    : assignments.get(null) ?? []
  bar.hidden = !assigning && !ships.length
  if (assigning) {
    bar.dataset.orderTarget = 'reserve'
    bar.tabIndex = 0
    bar.setAttribute('role', 'group')
    bar.setAttribute('aria-label', 'Fleet reserve')
  } else {
    delete bar.dataset.orderTarget
    bar.removeAttribute('tabindex')
    bar.removeAttribute('role')
    bar.removeAttribute('aria-label')
  }
  const focusedShip = bar.contains(document.activeElement) ? document.activeElement.dataset.orderUnit : undefined
  if (bar.hidden) {
    bar.replaceChildren()
    return
  }
  const heading = node('b', assigning ? 'Fleet reserve' : 'Orbital fleet')
  const controls = ships.map(ship => {
    const order = orderUnits.get(ship.id)
    const faction = state.seats.find(seat => seat.id === ship.owner)
    const original = state.seats.find(seat => seat.id === ship.originalOwner)
    const label = order?.label ?? `${faction?.name ?? 'Unknown faction'} ${ship.flagship ? 'flagship' : 'starship'}`
    const tooltip = [label, ship.id, ship.salvage && 'Restored from the wrecks', ship.mission,
      original && `Original faction · ${original.name}`].filter(Boolean).join(' · ')
    const tag = node(order ? 'button' : 'span', undefined, 'fleet-tag')
    tag.title = tooltip
    tag.append(unitGlyph({ kind: 'ship', flagship: ship.flagship, color: faction?.color ?? '#bed1e3' }))
    if (order) {
      tag.type = 'button'
      tag.dataset.orderUnit = ship.id
      const choice = order.read()
      tag.setAttribute('aria-label', `${label} · ${choice.label}`)
    } else {
      tag.setAttribute('role', 'img')
      tag.setAttribute('aria-label', label)
    }
    return tag
  })
  if (onSurface && controls.some(control => control.dataset.orderUnit)) {
    const reserve = node('button', 'Stay in orbit', 'quiet fleet-reserve')
    reserve.type = 'button'
    reserve.dataset.orderTarget = 'reserve'
    controls.push(reserve)
  }
  if (assigning && !controls.length) controls.push(node('span', 'Drop here to return a starship.'))
  bar.replaceChildren(heading, ...controls)
  if (focusedShip) controls.find(control => control.dataset.orderUnit === focusedShip)?.focus({ preventScroll: true })
}

function render() {
  const source = replay ?? (showingPreview ? preview : match ?? preview)
  if (!source) return
  const frames = source.events.filter(event => event.snapshot)
  const frame = position === null ? null : frames[Math.min(position, frames.length - 1)]
  const state = frame ? { ...source, ...frame.snapshot } : source
  const { board, seats, owners } = state
  const onSurface = view === 'surface'
  const single = source !== preview && source.gameType === 'planet'
  $('workspace').dataset.single = String(single)
  $('scores').closest('.campaign-standing').inert = onSurface && !single
  $('back-to-system').hidden = single
  const year = frame?.year ?? source.year
  const turn = frame?.turn ?? source.turn
  const date = 'Year ' + year + (turn ? ' · Turn ' + turn + ' of 4' : '')
  const visibleEvents = source.events.filter(event => event.year === year && (!frame || event.seq <= frame.seq))
  const imperialOrders = source.events.filter(event => ['sanctions', 'flagshipOrders', 'flagshipSalvage'].includes(event.type)
    && (!frame || event.seq <= frame.seq) && (event.forYear === year || event.forYear === year + 1))
  const planetSanctions = imperialOrders.filter(event => event.type === 'sanctions').flatMap(({ forYear, sanctions }) =>
    sanctions.map(order => ({ ...order, forYear })))
  const orders = revealedOrders(visibleEvents, turn, source.conflict === 'human' || source.conflict === 'emperor')
  const drafts = lobbySession && !replay && !frame ? draftOrders([...taskForms.values()]) : []
  const name = id => seats.find(seat => seat.id === id)?.name ?? id
  const planet = board.planets.find(world => world.id === worldId) ?? board.planets[0]
  worldId = planet.id
  $('perspective').textContent = onSurface ? 'Admiral’s view' : 'Emperor’s view'
  $('view-heading').textContent = onSurface ? planet.name : 'Orbital orrery'
  const description = onSurface && typeof planet.description === 'string' ? planet.description.trim() : ''
  $('planet-description').textContent = description
  $('planet-description').hidden = !description
  const totalMetros = planet.surface.filter(id => board.regions[id].metro && board.regions[id].special?.type !== 'nativeHub').length
  $('summary').textContent = onSurface ? date + (single ? ` · ${Math.floor(totalMetros / 2) + 1} of ${totalMetros} metropolises to win` : '')
    : board.planets.length + (board.planets.length === 1 ? ' planet' : ' planets')
    + ' · ' + board.gateways.length + (board.gateways.length === 1 ? ' gateway pair' : ' gateway pairs') + ' · Seed ' + board.seed
    + (source !== preview && source.planetsToWin ? ` · Victory at ${source.planetsToWin} ${source.planetsToWin === 1 ? 'planet' : 'planets'}` : '')
  $('orbital-year').textContent = 'Year ' + String(year).padStart(2, '0')
  $('sanction-key').hidden = planetSanctions.length === 0
  orrery.update(state, year, factionsOnBoard(board, seats), planetSanctions)
  const live = !!match && match.status === 'running'
  const beforeLaunch = source === preview
  const last = source.events.at(-1)
  const winners = source.winners.map(name)
  $('status').classList.toggle('waiting', beforeLaunch || !!replay || !live)
  $('status').textContent = beforeLaunch ? 'System preview' : frame ? 'Reviewing campaign'
    : winners.length ? winners.join(' and ') + (winners.length > 1 ? ' share victory' : ' wins')
      : source.status === 'finished' ? 'Complete · no winner'
        : last?.type === 'decision' && source.status === 'running' ? name(last.seat) + ' · ' + source.phase : source.phase
  $('setup-panel').hidden = !beforeLaunch
  $('results-menu').hidden = source.status !== 'finished'
  $('stop').hidden = !live || (!!lobbySession && !lobbyState?.host)
  $('replay').hidden = !!setup?.publicUrl || (!!lobbySession && !showingPreview)
  if (!lobbySession) $('decision-panel').hidden = true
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
  const orderUnits = activeMapUnits()
  if (onSurface || activeVisit) renderMap(state, planet, orders, drafts, orderUnits)
  renderFleetTray(state, planet, onSurface, orderUnits)
  $('map-order-controls').hidden = orderUnits.size === 0
  $('map-order-hint').textContent = onSurface ? 'Drag a unit to its destination, or select the unit and destination.'
    : 'Drag starships between planets and the reserve. A fleet icon moves one ship at a time.'
  mapOrders.refresh()
  renderImperialOrders(state, imperialOrders, year)
  renderDiplomacy(source, visibleEvents, planet, year, frame)
  $('playback').hidden = frames.length < 2 || (!!lobbySession && live)
  $('playback-period').textContent = date
  $('frames').setAttribute('aria-valuetext', date)
  $('frames').max = Math.max(0, frames.length - 1)
  $('frames').value = position ?? Math.max(0, frames.length - 1)
  $('latest').hidden = position === null
  $('log-title').textContent = onSurface ? 'Tactical timeline' : 'Campaign log'
  $('log-year').textContent = beforeLaunch ? 'Awaiting launch' : date + (replay ? ' · Replay' : '')
  const labels = { decree: 'Public decree', openingClaim: 'Starting claim',
    deployments: 'Fleet assignments', eliteTraining: 'Weapons depot', spiceBlow: 'Spice blow', sandworms: 'Turn 4 · Sandworms', tide: 'Tide change',
    spores: 'Turn 2 · Hallucinogenic spores', sporesCleared: 'Turn 4 · Spores wear off' }
  const lines = visibleEvents
    .flatMap(event => {
      const period = event.type === 'supply' && event.turn === 0 ? 'Year-start replenishment'
        : event.season && event.turn ? 'Turn ' + event.turn + ' · ' + event.season : 'Strategy'
      const fallbackPhase = event.type === 'fallback' ? event.phase
        ?? ({ imperialConference: 'Imperial deliberations', briefings: 'Admiral briefings' }[event.stage]) : undefined
      const imperialLabel = event.type === 'sanctions' ? 'Sanctions · Year ' + event.forYear
        : event.type === 'flagshipOrders' ? 'Flagships · Year ' + event.forYear
          : event.type === 'flagshipSalvage' ? 'Flagship salvage · Year ' + event.forYear : undefined
      const label = fallbackPhase ?? imperialLabel ?? labels[event.type] ?? (event.round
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

function customPlanetChoice(planet, checked = false) {
  const label = node('label', undefined, 'check-option')
  const input = node('input')
  input.type = 'checkbox'
  input.value = planet.id
  input.disabled = !!planet.invalid
  input.dataset.invalid = String(!!planet.invalid)
  input.checked = !input.disabled && checked
  const details = [planet.name, planet.biome, planet.maxStartingFactions && `Up to ${planet.maxStartingFactions} starts`,
    planet.imported && 'Imported', planet.invalid && 'Invalid map'].filter(Boolean)
  label.append(input, document.createTextNode(details.join(' · ')))
  return label
}

function updateSeats() {
  if (!setup) return
  const single = $('game-type').value === 'planet'
  $('planet-json').multiple = !single
  const mode = $('mode')
  const hasModels = !!setup.configured
  mode.closest('label').hidden = !!setup.publicUrl
  mode.querySelector('[value="agentic"]').disabled = !hasModels
  mode.querySelector('[value="emperor"]').disabled = !hasModels || single
  if (mode.selectedOptions[0]?.disabled) mode.value = hasModels ? 'agentic' : 'human'
  const models = mode.value !== 'human'
  const human = mode.value !== 'agentic'
  $('diplomacy-setting-label').textContent = mode.value === 'human' ? 'System diplomacy' : 'Planet diplomacy'
  const seatPicker = $('seats')
  const limit = models ? setup.configured.length : setup.factionNames.length
  const count = Math.min(Number(seatPicker.value), limit)
  for (const option of seatPicker.options) option.disabled = Number(option.value) > limit
  seatPicker.value = count
  const customOptions = [...$('custom-choices').querySelectorAll('input')]
  const selectedMap = single ? customOptions.find(input => input.checked) : undefined
  for (const input of customOptions) {
    if (selectedMap && input !== selectedMap) input.checked = false
    input.disabled = input.dataset.invalid === 'true' || (!!selectedMap && input !== selectedMap)
  }
  const customCount = selectedCustomPlanets().length
  const minimum = Math.max(2, customCount)
  $('planets').min = minimum
  $('planets').placeholder = 'Default ' + Math.max(count, customCount)
  if (!single && $('planets').value && Number($('planets').value) < minimum) $('planets').value = minimum
  const planetCount = single ? 1 : Math.max(minimum, Math.min(8, Math.floor(Number($('planets').value)) || Math.max(count, customCount)))
  const generated = planetCount - customCount
  for (const [id, hidden] of [['planets', single], ['gateways', single], ['victory-planets', single], ['local-seats', !human], ['countdown', !human]]) {
    $(id).closest('label').hidden = hidden
    $(id).disabled = hidden
  }
  $('victory-planets').max = planetCount
  if (!single) $('victory-planets').value = Math.min(Number($('victory-planets').value) || 1, planetCount)
  $('local-seats').max = count
  $('local-seats').value = Math.min(Number($('local-seats').value) || 1, count)
  const maxPairs = generated === 2 ? 2 : Math.min(generated * (generated - 1) / 2, Math.floor(3 * generated / 2))
  const gatewayInput = $('gateways')
  const previous = Number(gatewayInput.value)
  gatewayInput.replaceChildren(new Option('Off', '0'))
  for (let pairs = 2; pairs <= maxPairs; pairs++) gatewayInput.add(new Option(String(pairs), String(pairs)))
  gatewayInput.value = String(previous <= maxPairs ? previous : maxPairs)
  $('players').textContent = models ? setup.configured.slice(0, count).map(seat => seat.player).join(' · ')
    : setup.publicUrl ? 'Invite players by sharing the lobby code.'
      : hasModels ? 'Every faction is controlled by a human.' : 'Human play is available now. Start the server with a model roster to enable LLM modes.'
  $('launch').textContent = human ? 'Create lobby' : 'Launch skirmish'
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
  const gameType = $('game-type').value
  return {
    gameType, conflict: $('mode').value, seats,
    planets: gameType === 'planet' ? 1 : Number($('planets').value) || Math.max(seats, customPlanets.length),
    planetsToWin: gameType === 'planet' ? 1 : Number($('victory-planets').value),
    countdown: Number($('countdown').value), localSeats: Number($('local-seats').value),
    customPlanets,
    gateways: gameType === 'planet' ? 0 : Number($('gateways').value), obstaclePercent: Number($('obstacles').value),
    maxYears: Number($('years').value), diplomacy: $('diplomacy').checked,
    factionNames: Array.from({ length: seats }, (_, index) => factionNames[index] ?? ''),
    ...(seed ? { seed } : {}),
  }
}

async function poll() {
  try {
    if (!busy && lobbySession && screen !== 'title' && !showingPreview) await refreshLobby()
    else if (!setup.publicUrl && !busy && screen === 'game' && !showingPreview && !lobbySession) {
      const previous = match
      const lastSequence = previous?.events.at(-1)?.seq ?? 0
      const update = await request('/match?' + new URLSearchParams({ id: previous?.id ?? '', after: lastSequence }))
      if (screen !== 'game' || showingPreview || lobbySession || match !== previous) return
      if (!update) match = undefined
      else if (previous?.id === update.id) match = { ...update, events: [...previous.events, ...update.events] }
      else match = update
      if (match && match.status !== 'running' && !match.saveError && !listedReplays.includes(match.id)) {
        const finished = match
        const { replays } = await request('/setup')
        if (match !== finished) return
        replayOptions(replays)
      }
      if (match?.saveError) report(match.saveError)
      if (!replay && (update?.events.length || previous?.status !== match?.status)) showMatch()
      if (update) playGameUpdates('match:' + update.id, update.events)
    }
  } catch (error) {
    if (screen === 'lobby') $('lobby-status').textContent = error.message
    else if (screen === 'handoff') $('handoff-status').textContent = error.message
    else report(error.message)
  } finally {
    setTimeout(poll, 850)
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  busy = true
  report()
  $('preview').disabled = $('launch').disabled = $('setup-menu').disabled = true
  try {
    const options = campaignOptions()
    const key = JSON.stringify(options)
    if (event.submitter === $('preview')) {
      preview = await request('/preview', options)
      previewKey = key
      showingPreview = true
    } else {
      if (key === previewKey) options.seed = preview.board.seed
      if (options.conflict !== 'agentic') {
        await enterLobby(await request('/lobbies', options))
        return
      }
      match = await request('/match', options)
      showingPreview = false
      playGameUpdates('match:' + match.id, match.events)
    }
    replay = undefined
    position = null
    $('replay').value = ''
    showMatch()
  } catch (error) {
    report(error.message)
  } finally {
    busy = false
    $('preview').disabled = $('launch').disabled = $('setup-menu').disabled = false
  }
})
$('stop').addEventListener('click', async () => {
  try {
    if (lobbySession) {
      await lobbyRequest('stop', {})
      await refreshLobby()
    } else await request('/stop', { id: match.id })
  } catch (error) { report(error.message) }
})
$('replay').addEventListener('change', async event => {
  const select = event.target
  const id = select.value
  try {
    const next = id ? await request('/replays/' + id) : undefined
    if (screen !== 'game' || select.value !== id) return
    replay = next
    showingPreview = false
    position = null
    if (replay?.gameType !== 'planet') snapToView()
    showMatch()
  } catch (error) {
    if (screen === 'game' && select.value === id) report(error.message)
  }
})
$('frames').addEventListener('input', event => { position = Number(event.target.value); render() })
$('latest').addEventListener('click', () => { position = null; render() })
function changeTilt(angle) {
  $('tilt').value = angle
  $('setting-tilt').value = angle
  $('tilt-angle').value = angle + '°'
  $('tilt').setAttribute('aria-valuetext', angle + ' degrees')
  orrery.setTilt(angle)
}
$('tilt').addEventListener('input', event => changeTilt(Number(event.target.value)))
$('setting-tilt').addEventListener('input', event => {
  changeTilt(Number(event.target.value))
  localStorage.setItem('stellar-tilt', event.target.value)
})
$('back-to-system').addEventListener('click', () => visitPlanet(null))
compactMap.addEventListener('change', fitSurfaceMap)
async function setSound(enabled, confirm = true) {
  soundEnabled = await sound.setEnabled(enabled)
  $('sound').textContent = soundEnabled ? 'Sound on' : 'Sound off'
  $('sound').setAttribute('aria-pressed', soundEnabled)
  $('setting-sound').checked = soundEnabled
  localStorage.setItem('stellar-sound', String(soundEnabled))
  if (confirm && soundEnabled) sound.play('enabled')
}
$('sound').addEventListener('click', () => setSound(!soundEnabled))
$('setting-sound').addEventListener('change', event => setSound(event.target.checked))
document.addEventListener('click', event => {
  if (!event.target.closest('#sound, #setting-sound') && !soundEnabled && localStorage.getItem('stellar-sound') === 'true') {
    void setSound(true, false)
  }
}, { capture: true, once: true })
$('settings-menu').addEventListener('click', () => $('settings-dialog').showModal())
$('create-skirmish').addEventListener('click', () => {
  lobbySession = undefined
  lobbyState = undefined
  seatId = undefined
  showingPreview = true
  clearPlayerView()
  showMatch()
})
$('title-link').addEventListener('click', event => {
  event.preventDefault()
  returnToMainMenu({ discardLobby: lobbyState?.status === 'finished' })
})
$('results-menu').addEventListener('click', () => returnToMainMenu({ discardLobby: lobbyState?.status === 'finished' }))
$('setup-menu').addEventListener('click', () => returnToMainMenu())
$('join-menu').addEventListener('click', () => {
  $('join-error').hidden = true
  $('join-dialog').showModal()
})
$('join-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  busy = true
  try {
    const code = $('lobby-code').value.trim().toUpperCase()
    await enterLobby(await request(`/lobbies/${code}/join`, {}))
    $('join-dialog').close()
  } catch (error) {
    $('join-error').textContent = error.message
    $('join-error').hidden = false
  } finally { busy = false }
})
$('resume-lobby').addEventListener('click', async () => {
  try { await enterLobby(JSON.parse(sessionStorage.getItem('stellar-lobby'))) }
  catch (error) { $('lobby-status').textContent = error.message }
})
$('lobby-start').addEventListener('click', async () => {
  if (busy) return
  busy = true
  try {
    if (lobbyState.status === 'waiting') await lobbyRequest('start', {})
    lobbyOverview = false
    await refreshLobby()
  } catch (error) { $('lobby-status').textContent = error.message }
  finally { busy = false }
})
$('lobby-leave').addEventListener('click', async () => {
  if (busy) return
  busy = true
  try {
    if (lobbyState?.host && ['waiting', 'running'].includes(lobbyState.status)) await lobbyRequest('stop', {})
    if (!lobbyState?.host && lobbyState?.status === 'waiting') await lobbyRequest('leave', {})
    const canResume = !lobbyState?.host && lobbyState?.status === 'running'
    returnToMainMenu({ discardLobby: !canResume })
  } catch (error) { $('lobby-status').textContent = error.message }
  finally { busy = false }
})
$('handoff-leave').addEventListener('click', () => {
  if (lobbyState.status === 'finished') return returnToMainMenu({ discardLobby: true })
  lobbyOverview = true
  renderLobby()
})
$('handoff-open').addEventListener('click', async () => {
  if (busy || !handoffSeat) return
  busy = true
  try {
    seatId = handoffSeat
    previousLocalSeat = seatId
    await refreshLobby()
    $('decision-title').setAttribute('tabindex', '-1')
    $('decision-title').focus()
  } catch (error) { $('handoff-status').textContent = error.message }
  finally { busy = false }
})
$('orders-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (busy || !taskForms.size) return
  busy = true
  mapOrders.reset()
  $('lock-orders').disabled = true
  try {
    const answers = Object.fromEntries([...taskForms].map(([id, form]) => [id, form.read()]))
    await lobbyRequest('orders', { seat: seatId, answers })
    sound.play('locked')
    report()
    if (lobbyState.allowed.length > 1) {
      previousLocalSeat = seatId
      seatId = undefined
      clearPlayerView()
      showScreen('handoff')
      $('handoff-open').hidden = true
      $('handoff-status').textContent = 'Orders locked. Waiting for the next seat.'
    }
    await refreshLobby()
  } catch (error) { report(error.message) }
  finally {
    busy = false
    $('lock-orders').disabled = false
  }
})
$('order-tasks').addEventListener('change', event => {
  if (event.target.matches('select[data-order-input]')) {
    sound.play('order')
    mapOrders.reset()
    render()
  }
})
$('system-message-form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const send = $('send-system-message')
  const input = $('system-message')
  const draft = input.value
  if (form.hidden || send.disabled || !draft.trim()) return
  const session = lobbySession
  const seat = seatId
  send.disabled = true
  try {
    if (await sendLobbyMessage(undefined, $('system-recipient').value, draft) && session === lobbySession && seat === seatId
      && input.value === draft) input.value = ''
  } finally { send.disabled = false }
})
$('rules').addEventListener('click', () => $('rulebook').showModal())
for (const id of ['game-type', 'mode', 'seats', 'planets']) $(id).addEventListener('change', updateSeats)
$('custom-choices').addEventListener('change', updateSeats)
$('import-planet').addEventListener('click', () => $('planet-json').click())
$('planet-json').addEventListener('change', async event => {
  const files = [...event.target.files]
  event.target.value = ''
  if (busy || !files.length) return
  busy = true
  for (const id of ['preview', 'launch', 'import-planet']) $(id).disabled = true
  const status = $('planet-import-status')
  status.hidden = false
  status.textContent = 'Checking planet maps…'
  const results = []
  try {
    for (const file of files) {
      try {
        let data
        try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')) }
        catch { throw new Error('Choose a valid JSON export from Planet Maker.') }
        const planet = await request('/custom-planets/import', data)
        const existing = [...$('custom-choices').querySelectorAll('input')]
        let input = existing.find(choice => choice.value === planet.id)
        if (!input) {
          const choice = customPlanetChoice(planet)
          $('custom-choices').append(choice)
          input = choice.querySelector('input')
        }
        if ($('game-type').value === 'planet') for (const choice of existing) choice.checked = false
        const canSelect = input.checked || selectedCustomPlanets().length < 8
        if (canSelect) input.checked = true
        results.push(canSelect ? `${planet.name} imported and selected.` : `${planet.name} imported. Uncheck a planet to select it.`)
        updateSeats()
      } catch (error) {
        results.push(`${file.name} — ${error.message}`)
      }
    }
  } finally {
    status.textContent = results.join('\n')
    for (const id of ['preview', 'launch', 'import-planet']) $(id).disabled = false
    busy = false
  }
})
setInterval(updateClock, 250)

try {
  setup = await request('/setup')
  preview = setup.preview
  if (setup.publicUrl) {
    $('join-instructions').textContent = 'Enter the lobby code shared by the host.'
    $('import-planet').hidden = true
  }
  if (setup.campaignDefaults?.planets !== undefined) {
    $('planets').value = setup.campaignDefaults.planets
    if (setup.campaignDefaults.planets === 1) $('game-type').value = 'planet'
  }
  $('custom-choices').replaceChildren(...(setup.customPlanets ?? []).map(planet =>
    customPlanetChoice(planet, !!setup.campaignDefaults?.customPlanets?.includes(planet.id))))
  if (setup.configured) $('mode').value = 'agentic'
  $('seats').value = setup.preview.seats.length
  updateSeats()
  replayOptions(setup.replays)
  changeTilt(Number(localStorage.getItem('stellar-tilt')) || 52)
  $('setting-sound').checked = localStorage.getItem('stellar-sound') === 'true'
  const saved = sessionStorage.getItem('stellar-lobby')
  if (saved) {
    try { await enterLobby(JSON.parse(saved)) }
    catch {
      sessionStorage.removeItem('stellar-lobby')
      lobbySession = undefined
      showScreen('title')
    }
  }
  if (screen === 'game') showMatch()
  void poll()
} catch (error) {
  report(error.message)
  $('title-error').textContent = error.message
  $('title-error').hidden = false
}
