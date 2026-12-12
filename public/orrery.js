import { structureIcons } from './surface-markers.js'
import { biomeKey } from './terrain.js'

const TAU = Math.PI * 2
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const mix = (from, to, t) => from + (to - from) * t
const smooth = (from, to, value) => {
  const t = clamp((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}
const phases = [-2.23, 0.37, 2.68, -0.52, -1.86, 0.98, 1.65, 3.12]
const colors = [
  [[28, 57, 75], [133, 151, 114], [220, 222, 174], '#a5d7f3'],
  [[67, 41, 41], [179, 101, 65], [232, 166, 107], '#f4b990'],
  [[33, 64, 75], [90, 143, 157], [194, 224, 219], '#a8e7ef'],
  [[48, 45, 72], [137, 116, 158], [216, 186, 185], '#c4b7ff'],
  [[43, 56, 48], [115, 156, 117], [201, 218, 156], '#c8e5a2'],
  [[62, 50, 44], [173, 134, 90], [228, 205, 159], '#f9d797'],
  [[36, 58, 85], [108, 133, 183], [202, 222, 237], '#a3bbff'],
  [[65, 38, 60], [166, 104, 125], [226, 180, 189], '#ffadcc'],
]
const biomeColors = { oceanic: 2, desert: 5, 'gas giant + moons': 3, ecumenopolis: 6, jungle: 4, fungal: 7 }
const resourceColors = { metro: '#ffd899', starport: '#a6e0ff', gateway: '#eeb1ff' }
const structurePaths = new Map()
const seedOf = text => Array.from(text).reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0

const hexPosition = (q, r) => [Math.sqrt(3) * (q + r / 2), 1.5 * r]

export function surfaceGeometry(planet) {
  const bodies = new Map()
  let size = planet.hexes.length > 20 ? 38 : 51
  if (planet.bodies) {
    const [primary, firstMoon, secondMoon] = planet.bodies
    const layout = planet.bodies.length === 3 ? [firstMoon, primary, secondMoon] : planet.bodies
    const spans = layout.map(body => body.radius ? Math.sqrt(3) * (2 * body.radius + 1) : 4.8)
    const width = spans.reduce((sum, span) => sum + span, 0) + 1.5 * (spans.length - 1)
    const tallest = Math.max(...layout.map(body => body.radius))
    size = Math.min(51, 646 / width, 365 / (3 * tallest + 2))
    let left = 350 - width * size / 2
    for (const [i, body] of layout.entries()) {
      bodies.set(body.id, { ...body, x: left + spans[i] * size / 2, y: 210 })
      left += (spans[i] + 1.5) * size
    }
  }
  return { size, bodies, point(q, r, bodyId) {
    const [x, y] = hexPosition(q, r)
    return [(bodies.get(bodyId)?.x ?? 350) + size * x, 210 + size * y]
  } }
}

function noise(x, y, seed) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const u = smooth(0, 1, x - ix)
  const v = smooth(0, 1, y - iy)
  const cell = (a, b) => {
    const n = Math.imul(a, 1619) ^ Math.imul(b, 31337) ^ seed
    return ((Math.imul(n ^ (n >>> 13), 1274126177) ^ (n >>> 7)) >>> 0) / 4294967296
  }
  return mix(mix(cell(ix, iy), cell(ix + 1, iy), u), mix(cell(ix, iy + 1), cell(ix + 1, iy + 1), u), v)
}

function texture(seed, tones, gasGiant = false) {
  const size = 288
  const raster = document.createElement('canvas')
  raster.width = raster.height = size
  const ctx = raster.getContext('2d')
  const pixels = ctx.createImageData(size, size)
  const [sea, land, high] = tones
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = (x + 0.5) * 2 / size - 1
      const b = (y + 0.5) * 2 / size - 1
      const r = a * a + b * b
      if (r >= 1) continue
      const z = Math.sqrt(1 - r)
      const u = Math.atan2(a, z) * 2.2
      const v = Math.asin(b) * 2.2
      const coarse = noise(u, v, seed)
      const grain = noise(u * 7, v * 7, seed + 19)
      const relief = 0.62 * coarse + 0.25 * noise(u * 2.9, v * 2.9, seed + 9) + 0.13 * grain
      const cloud = noise(u * 2 + coarse, v * 6, seed + 263) + grain * 0.15
      const snow = smooth(.66, .86, relief + (Math.abs(b) ** 5) * .21)
      const fog = 0.57 * smooth(.57, .88, cloud)
      const bands = (1 + Math.sin(v * 13 + noise(u * 2.5, v * 2.1, seed + 73) * 2.7)) / 2
      const shore = gasGiant ? bands : smooth(.40, .53, relief)
      const shading = (.63 + .37 * z) * (.87 + .22 * grain)
      const i = (y * size + x) * 4
      for (let channel = 0; channel < 3; channel++) {
        const ground = mix(mix(sea[channel], land[channel], shore), high[channel], snow)
        pixels.data[i + channel] = mix(ground * shading, 209 + channel * 9, fog)
      }
      pixels.data[i + 3] = clamp((1 - Math.sqrt(r)) * size) * 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return raster
}

function circle(ctx, x, y, r) {
  ctx.beginPath()
  ctx.arc(x, y, Math.max(0, r), 0, TAU)
}

function radial(ctx, x, y, radius, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
  stops.forEach(([position, color]) => gradient.addColorStop(position, color))
  return gradient
}

function star(ctx, x, y, radius, detail) {
  ctx.fillStyle = radial(ctx, x, y, radius * 3.3, [
    [0, '#ffc979c2'], [.24, '#fdae6455'], [.43, '#db793f24'], [1, '#dd663800'],
  ])
  ctx.fillRect(x - radius * 3.3, y - radius * 3.3, radius * 6.6, radius * 6.6)
  circle(ctx, x, y, radius)
  ctx.fillStyle = radial(ctx, x - radius * .16, y - radius * .18, radius * 1.37, [
    [0, '#fffbe2'], [.32, '#fff0bd'], [.65, '#ffbe73'], [.93, '#ec763e'], [1, '#b84929'],
  ])
  ctx.fill()
  ctx.save()
  ctx.clip()
  for (const [a, r, dot] of detail) {
    circle(ctx, x + Math.cos(a) * r * radius, y + Math.sin(a) * r * radius, dot * radius)
    ctx.fillStyle = '#de74362f'
    ctx.fill()
  }
  ctx.restore()
  circle(ctx, x, y, radius + 1)
  ctx.strokeStyle = '#ffe0a5a2'
  ctx.lineWidth = 1
  ctx.stroke()
}

function shipGlyph(ctx, x, y, size, angle, color, flagship = false) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.beginPath()
  ctx.moveTo(size, 0)
  if (flagship) {
    ctx.lineTo(size * .08, -size * .44)
    ctx.lineTo(size * .48, -size * .85)
    ctx.lineTo(-size * .8, -size * .94)
    ctx.lineTo(-size * .45, 0)
    ctx.lineTo(-size * .8, size * .94)
    ctx.lineTo(size * .48, size * .85)
    ctx.lineTo(size * .08, size * .44)
  } else {
    ctx.lineTo(-size * .65, -size * .57)
    ctx.lineTo(-size * .37, 0)
    ctx.lineTo(-size * .65, size * .57)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function drawStructure(ctx, type, x, y, size) {
  const icon = structureIcons[type]
  if (!structurePaths.has(type)) structurePaths.set(type, [new Path2D(icon.outline), new Path2D(icon.detail)])
  const [outline, detail] = structurePaths.get(type)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 7, size / 7)
  ctx.fillStyle = icon.fill
  ctx.fill(outline)
  ctx.strokeStyle = icon.stroke
  ctx.lineWidth = 2.2
  ctx.stroke(outline)
  ctx.strokeStyle = icon.detailColor
  ctx.lineWidth = icon.detailWidth
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.stroke(detail)
  ctx.restore()
}

function globe(ctx, object, x, y, starX, starY, progress, zoom) {
  const { radius: r, world } = object
  const direction = Math.atan2(starY - y, starX - x)
  const dx = Math.cos(direction)
  const dy = Math.sin(direction)
  const rim = world.tones[3]
  circle(ctx, x, y, r * 1.13)
  ctx.fillStyle = radial(ctx, x, y, r * 1.13, [[.72, rim + '64'], [.91, rim + '34'], [1, rim + '00']])
  ctx.fill()

  ctx.save()
  circle(ctx, x, y, r)
  ctx.clip()
  ctx.drawImage(world.texture, x - r, y - r, r * 2, r * 2)
  const shade = ctx.createLinearGradient(x + dx * r, y + dy * r, x - dx * r, y - dy * r)
  shade.addColorStop(0, '#ffebb22c')
  shade.addColorStop(.44, '#0d111a12')
  shade.addColorStop(.72, '#040914d0')
  shade.addColorStop(1, '#030711f3')
  ctx.fillStyle = shade
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
  for (const mark of world.markers) {
    const mx = x + mark.x * r
    const my = y + mark.y * r
    const night = smooth(.04, .52, -(mark.x * dx + mark.y * dy))
    const size = clamp(r * .04, 1.1, 2.1)
    if (mark.type === 'metro') {
      const glow = size * (1.9 + night * 1.8)
      ctx.fillStyle = radial(ctx, mx, my, glow, [[0, '#ffe1a4e0'], [.31, '#ffba6464'], [1, '#ffb65b00']])
      ctx.fillRect(mx - glow, my - glow, glow * 2, glow * 2)
      ctx.fillStyle = '#ffe5b4'
      for (const [ox, oy] of [[0, 0], [-.81, -.55], [.82, .41], [-.28, .88]]) {
        circle(ctx, mx + ox * size, my + oy * size, (ox ? .25 : .49) * size)
        ctx.fill()
      }
    } else if (structureIcons[mark.type]) {
      drawStructure(ctx, mark.type, mx, my, size)
    } else {
      ctx.strokeStyle = resourceColors[mark.type]
      ctx.lineWidth = .68
      if (mark.type === 'gateway') {
        circle(ctx, mx, my, size * .7)
        ctx.stroke()
        circle(ctx, mx, my, size * .24)
        ctx.fillStyle = resourceColors.gateway
        ctx.fill()
      } else {
        ctx.beginPath()
        ctx.moveTo(mx, my - size * .8)
        ctx.lineTo(mx - size * .65, my + size * .56)
        ctx.lineTo(mx + size * .65, my + size * .56)
        ctx.closePath()
        ctx.stroke()
      }
    }
  }
  if (progress > .1 && progress < .8) {
    for (const ship of object.ships) {
      const [sx, sy] = ship.position
      shipGlyph(ctx, x + sx * .69 - dx * r * .28, y + sy * .69 - dy * r * .28, ship.size * 1.5, ship.angle, '#070a1280', ship.flagship)
    }
  }
  ctx.restore()

  const limb = ctx.createLinearGradient(x + dx * r, y + dy * r, x - dx * r, y - dy * r)
  limb.addColorStop(0, rim + 'df')
  limb.addColorStop(.55, rim + '5a')
  limb.addColorStop(1, rim + '17')
  circle(ctx, x, y, r)
  ctx.strokeStyle = limb
  ctx.lineWidth = Math.max(.7, Math.min(1.8, .9 * zoom))
  ctx.stroke()
}

function cloudBreach(ctx, width, height, progress, tint) {
  const opacity = smooth(.38, .66, progress) * (1 - smooth(.7, .97, progress))
  if (opacity < .01) return
  const drift = smooth(.43, .91, progress)
  const span = Math.max(width, height)
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  ctx.globalAlpha = opacity * .66
  for (let i = 0; i < 18; i++) {
    const angle = i * 2.39996
    const d = span * (.08 + .48 * drift + (i % 4) * .031)
    const x = width * .5 + Math.cos(angle) * d
    const y = height * .5 + Math.sin(angle) * d * .58
    const radius = span * (.14 + (i % 3) * .035)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle * .3)
    ctx.scale(1, .29 + (i % 4) * .068)
    ctx.fillStyle = radial(ctx, 0, 0, radius, [[0, tint + '50'], [.34, tint + '26'], [.66, tint + '12'], [1, tint + '00']])
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2)
    ctx.restore()
  }
  ctx.restore()
}

export function createOrrery({ canvas, targets, surface, onPlanet, onLock }) {
  const ctx = canvas.getContext('2d')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const starDetail = Array.from({ length: 105 }, (_, i) => [i * 2.39996, Math.sqrt((i + .5) / 105), .018 + i % 5 * .008])
  let width = 0
  let height = 0
  let scale = 1
  let boardKey
  let state
  let worlds = []
  let tilt = 52
  let displayedYear = 1
  let yearTween
  let flight
  let selected
  let progress = 0
  let frame = 0

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw)
  }

  const initials = name => name.trim().split(/\s+/).slice(0, 3).map(word => Array.from(word)[0]).join('').toUpperCase()

  function createWorlds(board) {
    const endpoints = new Set(board.gateways.flat())
    return board.planets.map((planet, index) => {
      const seed = seedOf(board.seed + ':' + planet.id)
      const primaryRadius = planet.bodies?.[0]?.radius
        ?? Math.max(...planet.hexes.map(({ q, r }) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r))))
      const orbitalRadius = primaryRadius === 0 ? 10 : primaryRadius
      const sizeScale = 1 + (orbitalRadius - 5) * .05
      const tones = colors[biomeColors[biomeKey(planet.biome ?? '')]] ?? colors[index % colors.length]
      const markers = planet.hexes.filter(hex => hex.resource).map(hex => ({ ...hex, type: hex.resource }))
      if (!markers.length) {
        for (const id of planet.surface) {
          const region = board.regions[id]
          for (const type of [...Object.keys(resourceColors), ...Object.keys(structureIcons)]) {
            if (region[type] || (type === 'gateway' && endpoints.has(id))) markers.push({ type, bodyId: region.bodyId, ...region.anchor })
          }
        }
      }
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'planet-target'
      button.dataset.planet = planet.id
      const caption = document.createElement('span')
      caption.className = 'planet-caption'
      const label = document.createElement('span')
      label.className = 'planet-name'
      label.textContent = planet.name
      const control = document.createElement('span')
      control.className = 'planet-control'
      const banners = document.createElement('span')
      banners.className = 'planet-banners'
      banners.setAttribute('aria-hidden', 'true')
      const sanctions = document.createElement('span')
      sanctions.className = 'planet-sanctions'
      sanctions.setAttribute('aria-hidden', 'true')
      caption.append(label, control, banners, sanctions)
      const description = typeof planet.description === 'string' ? planet.description.trim() : ''
      const tooltip = document.createElement('span')
      tooltip.id = 'planet-tooltip-' + planet.id
      tooltip.className = 'planet-tooltip'
      tooltip.setAttribute('role', 'tooltip')
      button.append(caption, tooltip)
      button.addEventListener('click', () => onPlanet(planet.id))
      const fleetSlot = document.createElement('span')
      fleetSlot.className = 'planet-fleet-slot'
      fleetSlot.hidden = true
      const parts = (planet.bodies ?? [{ id: undefined }]).map((body, i) => {
        const colorsForBody = i === 0 ? tones : colors[(index + i * 2) % colors.length]
        const span = body.radius !== undefined ? body.radius * Math.sqrt(3)
          : Math.max(...planet.hexes.map(hex => Math.hypot(...hexPosition(hex.q, hex.r))))
        return {
          tones: colorsForBody, texture: texture(seed + i * 97, colorsForBody, body.radius === 0),
          markers: markers.filter(mark => mark.bodyId === body.id).map(({ q, r, type }) => {
            const [x, y] = hexPosition(q, r).map(value => value * .76 / Math.max(1, span))
            return { type, x, y }
          }),
        }
      })
      return { planet, index, seed, tones, parts, sizeScale, button, caption, control, banners, sanctions, description, tooltip, fleetSlot }
    })
  }

  function update(next, year, factions, sanctions = []) {
    const board = next.board
    const key = JSON.stringify([board.seed, board.planets.map(({ id, name, hexes, biome, description, bodies }) => [
      id, name, hexes.length, biome, description, bodies?.map(body => [body.id, body.radius]),
    ])])
    if (key !== boardKey || board.planets.some((planet, i) => planet !== worlds[i]?.planet
      && planet.hexes.map(hex => hex.region + (hex.resource ?? '')).join() !== worlds[i]?.layout)) {
      boardKey = key
      worlds = createWorlds(board)
      for (const world of worlds) world.layout = world.planet.hexes.map(hex => hex.region + (hex.resource ?? '')).join()
      targets.replaceChildren(...worlds.flatMap(world => [world.button, world.fleetSlot]))
      displayedYear = year
      yearTween = undefined
    }
    state = next
    if (reduced.matches) displayedYear = year
    else if ((yearTween?.to ?? displayedYear) !== year) yearTween = { from: displayedYear, to: year, start: performance.now() }
    const names = new Map(factions.map(({ id, name }) => [id, name]))
    const factionName = id => names.get(id) ?? id
    const sanctionsByPlanet = Map.groupBy(sanctions, order => order.planet)
    const presence = new Map(board.planets.map(({ id }) => [id, new Set()]))
    for (const army of state.armies) presence.get(board.regions[army.at]?.planet)?.add(army.owner)
    for (const ship of state.fleet) if (!ship.landed) presence.get(ship.planet)?.add(ship.owner)
    for (const world of worlds) {
      const id = world.planet.id
      const winner = names.get(state.won[id])
      const present = factions.filter(faction => presence.get(id).has(faction.id))
      world.control.textContent = winner ? winner + ' control' : ''
      world.control.hidden = !winner
      world.banners.hidden = !present.length
      world.banners.replaceChildren(...present.map(({ name, color }) => {
        const banner = document.createElement('span')
        banner.className = 'planet-faction-banner'
        banner.title = name
        banner.textContent = initials(name)
        banner.style.setProperty('--faction-color', color)
        return banner
      }))
      const orders = sanctionsByPlanet.get(id) ?? []
      const sanctionsByYear = Map.groupBy(orders, order => order.forYear)
      world.sanctions.hidden = !orders.length
      world.sanctions.replaceChildren(...[...sanctionsByYear].map(([forYear, entries]) => {
        const targets = [...new Set(entries.map(({ target }) => factionName(target)))]
        const badge = document.createElement('span')
        badge.className = 'planet-sanction'
        badge.classList.toggle('pending', forYear > year)
        badge.textContent = '⊘ ' + (forYear > year ? `Y${forYear} · ` : '') + targets.map(initials).join(' · ')
        return badge
      }))
      const details = orders.map(({ forYear, from, target }) =>
        `Year ${forYear} · ${factionName(target)} sanctioned by ${factionName(from)}`)
      world.tooltip.textContent = [world.description, details.join('\n')].filter(Boolean).join('\n\n')
      world.tooltip.hidden = !world.tooltip.textContent
      if (world.tooltip.hidden) world.button.removeAttribute('aria-describedby')
      else world.button.setAttribute('aria-describedby', world.tooltip.id)
      const presenceLabel = present.length ? present.map(({ name }) => name).join(', ') + ' present' : ''
      world.button.setAttribute('aria-label', [world.planet.name, world.control.textContent, presenceLabel,
        orders.length ? 'Fleet sanctions' : ''].filter(Boolean).join('. '))
    }
    schedule()
  }

  function setFleetMarkers(markers) {
    for (const { planet, fleetSlot } of worlds) {
      const marker = markers?.get(planet.id)
      if (!marker && fleetSlot.hidden) continue
      const focused = fleetSlot.contains(document.activeElement) ? document.activeElement.dataset.orderUnit : undefined
      fleetSlot.replaceChildren(...(marker ? [marker] : []))
      fleetSlot.hidden = !marker
      if (focused && marker) {
        const buttons = [...marker.querySelectorAll('button')]
        const replacement = buttons.find(button => button.dataset.orderUnit === focused) ?? buttons[0]
        replacement?.focus({ preventScroll: true })
      }
    }
  }

  function flightTo(id, down, { instant = false } = {}) {
    if (flight) {
      const interrupted = flight
      flight = undefined
      interrupted.resolve()
    }
    selected = id
    targets.inert = true
    const to = down ? 1 : 0
    if (instant || reduced.matches || progress === to) {
      progress = to
      targets.inert = down
      schedule()
      return Promise.resolve()
    }
    return new Promise(resolve => {
      flight = { from: progress, to, start: performance.now(), duration: down ? 1360 : 960, resolve, locked: false }
      schedule()
    })
  }

  function resize() {
    const rect = canvas.getBoundingClientRect()
    width = rect.width
    height = rect.height
    scale = Math.min(devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    schedule()
  }

  function draw(now) {
    frame = 0
    if (flight) {
      const fraction = clamp((now - flight.start) / flight.duration)
      progress = mix(flight.from, flight.to, smooth(0, 1, fraction))
      if (flight.to === 1 && progress > .75 && !flight.locked) {
        flight.locked = true
        onLock()
      }
      if (fraction === 1) {
        const done = flight
        flight = undefined
        targets.inert = progress === 1
        done.resolve()
      }
    }
    if (yearTween) {
      const fraction = clamp((now - yearTween.start) / 1050)
      displayedYear = mix(yearTween.from, yearTween.to, smooth(0, 1, fraction))
      if (fraction === 1) yearTween = undefined
    }
    const scan = smooth(.63, 1, progress)
    surface.style.setProperty('--scan-radius', (scan * 97).toFixed(2) + '%')
    surface.style.setProperty('--scan-glow', (smooth(.60, .76, progress) * (1 - smooth(.88, 1, progress))).toFixed(3))
    surface.style.setProperty('--chart-opacity', smooth(.60, .84, progress).toFixed(3))
    surface.style.setProperty('--chart-scale', (1.10 - .10 * scan).toFixed(3))
    targets.style.opacity = String(1 - smooth(.01, .22, progress))
    if (!state || !width || !height) return

    const centerX = width * .5
    const centerY = height * .51
    const plane = Math.cos(tilt * Math.PI / 180)
    const tooltipWidth = Math.min(260, width - 16)
    const limitX = width * (width < 580 ? .387 : .408)
    const limitY = Math.min(height * .46 / Math.cos(27 * Math.PI / 180), limitX) * plane
    const camera = smooth(0, .94, progress)
    const shipColors = new Map(state.seats.map(seat => [seat.id, seat.color]))
    const standardRadius = clamp(Math.min(width, height * 1.62) * .037, 14, 36)
    const orbits = worlds.map((world, i) => {
      const fraction = mix(.255, 1, i / Math.max(1, worlds.length - 1))
      const angle = phases[i] + (world.seed % 23 - 11) * .007 + (displayedYear - 1) * (.21 / (1 + i * .28))
      const radius = standardRadius * world.sizeScale
      const rx = limitX * fraction
      const ry = limitY * fraction
      const x = centerX + Math.cos(angle) * rx
      const y = centerY + Math.sin(angle) * ry
      const ships = state.fleet.filter(ship => ship.planet === world.planet.id && !ship.landed).map((ship, j, fleet) => {
        const a = j * TAU / fleet.length - 1.21 + angle * .4
        return {
          position: [Math.cos(a) * radius * 1.48, Math.sin(a) * radius * .85],
          angle: a + Math.PI / 2, size: clamp(radius * .155, 3, 5.8) * (ship.flagship ? 1.28 : 1),
          color: shipColors.get(ship.owner) ?? '#dbe7f0', flagship: ship.flagship,
        }
      })
      return { world, x, y, rx, ry, radius, ships }
    })
    const target = orbits.find(object => object.world.planet.id === selected)
    const zoom = target ? Math.exp(Math.log(Math.max(width, height) * .74 / target.radius) * camera) : 1
    const cx = mix(centerX, target?.x ?? centerX, camera)
    const cy = mix(height / 2, target?.y ?? height / 2, camera)
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (progress < 1) {
      ctx.save()
      ctx.translate(centerX, height / 2)
      ctx.rotate(-.13 * Math.sin(Math.PI * camera))
      ctx.scale(zoom, zoom)
      ctx.translate(-cx, -cy)
      for (const { rx, ry } of orbits) {
        ctx.beginPath()
        ctx.ellipse(centerX, centerY, rx, ry, 0, 0, TAU)
        ctx.lineWidth = .85 / zoom
        ctx.strokeStyle = '#afbbcb58'
        ctx.stroke()
      }
      star(ctx, centerX, centerY, clamp(Math.min(width, height * 1.42) * .048, 24, 47), starDetail)
      for (const object of orbits.toSorted((a, b) => a.y - b.y)) {
        const { x, y, ships, radius } = object
        if (ships.length) {
          ctx.beginPath()
          ctx.ellipse(x, y, radius * 1.48, radius * .85, 0, 0, TAU)
          ctx.lineWidth = .8 / zoom
          ctx.strokeStyle = '#acd8f265'
          ctx.stroke()
        }
        for (const ship of ships.filter(ship => ship.position[1] < 0)) {
          shipGlyph(ctx, x + ship.position[0], y + ship.position[1], ship.size, ship.angle, ship.color, ship.flagship)
        }
        globe(ctx, { ...object, world: object.world.parts[0] }, x, y, centerX, centerY, object === target ? progress : 0, zoom)
        for (const [i, part] of object.world.parts.slice(1).entries()) {
          const body = object.world.planet.bodies[i + 1]
          const angle = displayedYear * .35 + i * 2.6 + object.world.index
          const orbit = radius * (1.54 + i * .21)
          const mx = x + Math.cos(angle) * orbit
          const my = y + Math.sin(angle) * orbit * .7
          globe(ctx, { world: part, radius: radius * (.23 + .083 * Math.min(4, body.radius)), ships: [] },
            mx, my, centerX, centerY, 0, zoom)
        }
        for (const ship of ships.filter(ship => ship.position[1] >= 0)) {
          shipGlyph(ctx, x + ship.position[0], y + ship.position[1], ship.size, ship.angle, ship.color, ship.flagship)
        }
        const { button, caption, sanctions, tooltip, fleetSlot } = object.world
        const needsRoom = !sanctions.hidden && y + radius + 10 + caption.offsetHeight > height
        button.classList.toggle('label-above', needsRoom || (object.world.index === 0 && y < centerY))
        button.style.left = x + 'px'
        button.style.top = y + 'px'
        button.style.setProperty('--diameter', radius * 2 + 'px')
        const markerWidth = fleetSlot.firstElementChild?.children.length > 1 ? 100 : 58
        const markerOnLeft = x + radius + markerWidth > width
        fleetSlot.classList.toggle('fleet-slot-left', markerOnLeft)
        fleetSlot.style.left = x + (markerOnLeft ? -1 : 1) * (radius + 6) + 'px'
        fleetSlot.style.top = Math.max(21, y - radius * .55) + 'px'
        if (!tooltip.hidden) {
          const tooltipLeft = clamp(x - tooltipWidth / 2, 8, width - tooltipWidth - 8)
          tooltip.style.width = tooltipWidth + 'px'
          tooltip.style.left = `calc(50% + ${tooltipLeft - x}px)`
        }
      }
      ctx.restore()
      cloudBreach(ctx, width, height, progress, target?.world.tones[3] ?? '#90b5d8')
    }
    if (flight || yearTween) schedule()
  }

  new ResizeObserver(resize).observe(canvas)
  return {
    update, setFleetMarkers, flightTo, setTilt(value) { tilt = value; schedule() },
  }
}
