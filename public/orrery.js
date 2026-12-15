import { structureIcons } from './surface-markers.js'
import { shipGlyph } from './unit-art.js'
import { biomeKey, planetBiome } from './terrain.js'

const TAU = Math.PI * 2
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const mix = (from, to, t) => from + (to - from) * t
const smooth = (from, to, value) => {
  const t = clamp((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}
const phases = [-2.23, 0.37, 2.68, -0.52, -1.86, 0.98, 1.65, 3.12]
// Deep terrain, shallows, lowlands, highlands and atmospheric tint.
const palettes = {
  oceanic: [[9, 47, 105], [16, 181, 187], [70, 139, 102], [198, 172, 110], [70, 175, 255]],
  desert: [[128, 48, 29], [209, 87, 38], [242, 139, 65], [255, 211, 147], [255, 146, 72]],
  giant: [[58, 30, 105], [119, 73, 170], [184, 139, 211], [255, 210, 209], [167, 117, 255]],
  volcanic: [[62, 22, 32], [255, 99, 25], [140, 55, 34], [247, 148, 64], [255, 102, 51]],
  glacial: [[10, 55, 100], [32, 174, 216], [121, 198, 217], [195, 227, 240], [116, 211, 255]],
  jungle: [[13, 56, 77], [78, 171, 123], [52, 132, 68], [180, 209, 83], [96, 229, 170]],
  ecumenopolis: [[26, 37, 66], [72, 100, 137], [130, 157, 187], [216, 214, 202], [114, 171, 255]],
  'ancient mechanical world': [[36, 29, 27], [105, 77, 43], [184, 135, 69], [255, 229, 168], [255, 184, 82]],
  fungal: [[53, 23, 87], [194, 78, 149], [165, 72, 133], [255, 168, 153], [216, 97, 244]],
  shattered: [[41, 34, 53], [115, 92, 122], [154, 126, 141], [225, 198, 187], [153, 129, 207]],
  'tomb world': [[34, 38, 43], [89, 114, 111], [133, 132, 108], [222, 201, 148], [118, 191, 172]],
  moon: [[44, 45, 54], [98, 95, 94], [140, 139, 143], [217, 210, 196], [124, 140, 172]],
}
const lightDirection = Math.atan2(-.6, -.8)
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

function fbm(x, y, seed, octaves) {
  let sum = 0
  let weight = .53
  for (let i = 0; i < octaves; i++) {
    sum += weight * (noise(x, y, seed + i * 131) - .5)
    const u = 1.61 * x + 1.32 * y
    y = -1.32 * x + 1.61 * y + 13
    x = u
    weight *= .53
  }
  return sum
}

// Curved city blocks sit between ring roads and radial transit lines.
function cityDistrict(u, v, seed) {
  const col = Math.round(u)
  const row = Math.round(v)
  const x = u - col
  const y = v - row
  const radius = Math.hypot(x, y)
  const angle = Math.atan2(y, x) + (seed % 8) * Math.PI / 16
  const ring = Math.min(Math.abs(radius - .105), Math.abs(radius - .265), Math.abs(radius - .43))
  const spoke = Math.abs(Math.sin(angle * 4)) * radius / 4
  const transit = Math.min(ring, spoke, .5 - Math.abs(y))
  const road = 1 - smooth(.002, .022, transit)
  const block = noise(Math.floor(u * 21), Math.floor(v * 21), seed)
  const sector = noise(col * 20 + Math.floor(radius * 11), row * 10 + Math.floor(angle * 4), seed + 13)
  const tower = noise(Math.floor(u * 95), Math.floor(v * 95), seed + 8)
  const hub = 1 - smooth(.015, .085, radius)
  return {
    metal: (.16 + block * .32 + sector * .4 + tower * .2) * (1 - road * .65),
    lights: road * (.55 + sector * .7) + hub * 1.9 + (tower > .75 ? block * sector * 2 : 0),
  }
}

// Bake the terrain, clouds and sunlight once per body. Rotate the shaded disk
// toward the star during orbital motion, keeping tactical anchors map-aligned.
function texture(seed, biome) {
  const [deep, shoal, low, high, air] = palettes[biome]
  const dry = ['desert', 'volcanic', 'shattered', 'moon', 'tomb world'].includes(biome)
  const giant = biome === 'giant'
  const city = biome === 'ecumenopolis' || biome === 'ancient mechanical world'
  const size = biome === 'moon' ? 96 : city ? 384 : 224
  const raster = document.createElement('canvas')
  raster.width = raster.height = size
  const ctx = raster.getContext('2d')
  const pixels = ctx.createImageData(size, size)
  const night = [3, 7, 19]
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (2 * i + 1) / size - 1
      const y = (2 * j + 1) / size - 1
      const d = x * x + y * y
      if (d >= 1) continue
      const z = Math.sqrt(1 - d)
      const v = Math.asin(y * .963 + x * .27)
      const a = Math.atan2(x * .963 - y * .27, z) * 2.5
      const b = v * 2.5
      const dot = (-x * .8 - y * .6) * .91 + z * .414
      const day = smooth(-.17, .28, dot)
      const light = .045 + day * (.42 + .61 * Math.sqrt(Math.max(0, dot)))
      const scatter = (1 - z) ** 3 * (.21 + .81 * day) + .24 * Math.exp(-Math.abs(dot) * 6)
      const rim = (1 - z) ** 9 * day * 140
      const idx = (j * size + i) * 4
      pixels.data[idx + 3] = 255 * clamp((1 - d) * size / 3)
      if (city) {
        const { metal, lights } = cityDistrict(a * .61 + .28, b * .61 - .19, seed)
        const glow = lights * (.16 + .84 * (1 - day))
        for (let k = 0; k < 3; k++) {
          const panel = mix(deep[k], high[k], metal)
          pixels.data[idx + k] = night[k] + panel * (light + .08) + scatter * air[k] + rim + glow * [255, 166, 69][k]
        }
        continue
      }
      const warp = fbm(a, b, seed + 22, 4)
      const fine = fbm(a * 15, b * 15, seed + 43, 4)
      const wind = fbm(a * 1.2, b * 1.6, seed + 123, 5)
      if (giant) {
        const lat = v * 11 + warp * 1.6 + wind * .62
        const band = .5 + .24 * Math.sin(lat) + .18 * Math.sin(3 * lat) + .08 * Math.sin(8 * lat)
          + .08 * Math.cos(17 * lat) + fine * .32
        for (let k = 0; k < 3; k++) {
          const sky = mix(mix(deep[k], low[k], band * 1.2), high[k], smooth(.58, .97, band))
          pixels.data[idx + k] = night[k] + sky * light + scatter * air[k] + rim
        }
      } else {
        const height = fbm(a + warp, b + warp * .7, seed, 8) + Math.abs(v) ** 4 * .043
        const coarse = fbm(a * 2.7, b * 2.7, seed + 76, 5)
        const ridges = 1 - Math.abs(fbm(a * 5 + warp * 6, b * 5, seed + 77, 5)) * 4
        const elevation = height + coarse * .14 + fine * .08
        const shore = dry ? smooth(-.18, .03, elevation) : smooth(.018, .035, elevation)
        const shallows = dry ? smooth(-.26, .13, height + fine * .25) : smooth(-.062, .038, elevation) * .9
        const snow = dry ? 0 : smooth(.72, 1.32, Math.abs(v) + elevation * .55 + coarse * .4)
        const hills = clamp((elevation - .05) * 3 + coarse * 1.4 + fine * .9 + ridges * .22)
        const wisp = fbm(a * 1.6 + wind * 1.8, b * 3.9 + warp * 5.7 + wind * 2.5, seed + 1, 7)
        const clouds = biome === 'moon' ? 0 : smooth(.024, .31, wisp + wind * .7 + fine * .17) * (dry ? .38 : .92)
        const spec = Math.exp(-((x + .47) ** 2 + (y + .33) ** 2) * 23) * (1 - shore) * 59
        for (let k = 0; k < 3; k++) {
          const sea = mix(deep[k], shoal[k], shallows)
          const land = mix(low[k], high[k], hills)
          const ground = mix(sea, land, shore) * (1 + .24 * coarse + .21 * ridges * shore + .23 * fine)
          const sky = mix(mix(ground, 242, snow), 240 + 5 * k, clouds)
          pixels.data[idx + k] = night[k] + (sky + spec) * light + scatter * air[k] + rim
        }
      }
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

export function fleetOrbit(fleet, radius, phase, now) {
  const rx = radius * 1.52
  const ry = radius + 3
  const rotation = phase + TAU * (now % 14000) / 14000
  const ships = fleet.map((ship, index) => {
    const angle = rotation + index * TAU / fleet.length
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return {
      ...ship, position: [rx * cos, ry * sin],
      angle: Math.atan2(ry * cos, -rx * sin),
      size: clamp(radius * .23, 5, 7.5) * (ship.flagship ? 1.18 : 1),
    }
  })
  return { rx, ry, ships }
}

function drawStructure(ctx, type, x, y, size) {
  const icon = structureIcons[type]
  if (!structurePaths.has(type)) structurePaths.set(type, [new Path2D(icon.outline), new Path2D(icon.detail)])
  const [outline, detail] = structurePaths.get(type)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 7, size / 7)
  ctx.fillStyle = '#091523'
  ctx.fill(outline)
  ctx.strokeStyle = icon.stroke
  ctx.lineWidth = icon.width
  ctx.stroke(outline)
  if (icon.detailWidth) {
    ctx.strokeStyle = icon.detailColor
    ctx.lineWidth = icon.detailWidth
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.stroke(detail)
  } else {
    ctx.fillStyle = icon.stroke
    ctx.fill(detail)
  }
  ctx.restore()
}

function globe(ctx, object, x, y, starX, starY, progress, zoom) {
  const { radius: r, world } = object
  const direction = Math.atan2(starY - y, starX - x)
  const dx = Math.cos(direction)
  const dy = Math.sin(direction)
  const rim = world.tint
  ctx.fillStyle = radial(ctx, x, y, r * 1.34, [[.6, rim + 'b8'], [.74, rim + '47'], [.82, rim + '11'], [1, rim + '00']])
  ctx.fillRect(x - r * 1.4, y - r * 1.4, r * 2.8, r * 2.8)

  ctx.save()
  circle(ctx, x, y, r)
  ctx.clip()
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(direction - lightDirection)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(world.texture, -r, -r, r * 2, r * 2)
  ctx.restore()
  for (const mark of world.markers) {
    const mx = x + mark.x * r
    const my = y + mark.y * r
    const night = smooth(-.22, .38, -(mark.x * dx + mark.y * dy))
    const size = clamp(r * .04, 1.1, 2.1)
    if (mark.type === 'metro') {
      const lightSize = Math.max(1.12 / zoom, r * .013)
      const glow = lightSize * 6.5
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = .16 + .84 * night
      ctx.fillStyle = radial(ctx, mx, my, glow, [[0, '#ffae66bb'], [.28, '#ff8d3f46'], [1, '#ff894100']])
      ctx.fillRect(mx - glow, my - glow, glow * 2, glow * 2)
      const count = clamp(Math.round(r * zoom * .7), 4, 100)
      for (let j = 0; j < count; j++) {
        const angle = noise(j * 11, 3, mark.seed) * TAU
        const spread = j ? noise(j * 6, 0, mark.seed + 32) ** 2 * r * .126 : 0
        const offset = Math.cos(angle) * spread
        circle(ctx, mx + offset, my + Math.sin(angle) * spread * .54 + offset * (mark.y - .15),
          lightSize * (j ? .07 + .288 * noise(j * 9, 1, 2) : .6))
        ctx.fillStyle = j % 4 ? '#f09547' : '#fffbd5'
        ctx.fill()
      }
      ctx.restore()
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
      shipGlyph(ctx, x + sx * .69 - dx * r * .28, y + sy * .69 - dy * r * .28, ship.size * 1.5, ship.angle, '#070a1280', ship.flagship, true)
    }
  }
  ctx.restore()

  const limb = ctx.createLinearGradient(x + dx * r, y + dy * r, x - dx * r, y - dy * r)
  limb.addColorStop(0, '#fffef0')
  limb.addColorStop(.36, rim + 'e8')
  limb.addColorStop(.7, rim + '1f')
  circle(ctx, x, y, r)
  ctx.strokeStyle = limb
  ctx.lineWidth = Math.max(.73 / zoom, r * .009)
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

export function createOrrery({ canvas, shipCanvas, targets, surface, onPlanet, onLock }) {
  const ctx = canvas.getContext('2d')
  const shipCtx = shipCanvas.getContext('2d')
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
  let tracks

  function schedule() {
    tracks = undefined
    if (!frame) frame = requestAnimationFrame(draw)
  }

  // Between map updates only the transparent ship layer needs to move.
  function drawFleets(now) {
    for (const { x, y, radius, phase, fleet } of tracks) {
      const { ships } = fleetOrbit(fleet, radius, phase, reduced.matches ? 0 : now)
      for (const ship of ships) {
        shipGlyph(shipCtx, x + ship.position[0], y + ship.position[1], ship.size, ship.angle, ship.color, ship.flagship)
      }
    }
    if (tracks.length && !reduced.matches) frame = requestAnimationFrame(draw)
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
      const biome = biomeKey(planetBiome(planet, index))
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
        const material = body.radius === 0 ? 'giant' : i ? 'moon' : Object.hasOwn(palettes, biome) ? biome : 'oceanic'
        const tint = '#' + palettes[material][4].map(channel => channel.toString(16).padStart(2, '0')).join('')
        const span = body.radius !== undefined ? body.radius * Math.sqrt(3)
          : Math.max(...planet.hexes.map(hex => Math.hypot(...hexPosition(hex.q, hex.r))))
        return {
          tint, texture: texture(seed + i * 97, material),
          markers: markers.filter(mark => mark.bodyId === body.id).map(({ q, r, type }) => {
            const [x, y] = hexPosition(q, r).map(value => value * .76 / Math.max(1, span))
            return { type, x, y, seed: seed + q * 113 + r * 241 }
          }),
        }
      })
      return { planet, index, seed, parts, sizeScale, button, caption, control, banners, sanctions, description, tooltip, fleetSlot }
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
    const fleets = Map.groupBy(state.fleet.filter(ship => ship.planet && !ship.landed), ship => ship.planet)
    const shipColors = new Map(factions.map(seat => [seat.id, seat.color]))
    for (const world of worlds) {
      const id = world.planet.id
      const fleet = fleets.get(id) ?? []
      for (const ship of fleet) presence.get(id).add(ship.owner)
      world.fleet = fleet.map(ship => ({ color: shipColors.get(ship.owner) ?? '#dbe7f0', flagship: ship.flagship }))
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
    canvas.width = shipCanvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = shipCanvas.height = Math.max(1, Math.round(height * scale))
    shipCtx.setTransform(scale, 0, 0, scale, 0, 0)
    schedule()
  }

  function draw(now) {
    frame = 0
    shipCtx.clearRect(0, 0, width, height)
    if (tracks) return drawFleets(now)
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
    const standardRadius = clamp(Math.min(width, height * 1.62) * .037, 14, 36)
    const orbits = worlds.map((world, i) => {
      const fraction = mix(.255, 1, i / Math.max(1, worlds.length - 1))
      const angle = phases[i] + (world.seed % 23 - 11) * .007 + (displayedYear - 1) * (.21 / (1 + i * .28))
      const radius = standardRadius * world.sizeScale
      const rx = limitX * fraction
      const ry = limitY * fraction
      const x = centerX + Math.cos(angle) * rx
      const y = centerY + Math.sin(angle) * ry
      return { world, x, y, rx, ry, radius, fleet: world.fleet, phase: angle * .4 - 1.21 }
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
        const { x, y, fleet, radius, phase } = object
        const orbit = fleetOrbit(fleet, radius, phase, reduced.matches ? 0 : now)
        const ships = progress ? orbit.ships : []
        if (fleet.length) {
          ctx.beginPath()
          ctx.ellipse(x, y, orbit.rx, orbit.ry, 0, 0, TAU)
          ctx.lineWidth = .8 / zoom
          ctx.strokeStyle = '#acd8f265'
          ctx.stroke()
        }
        for (const ship of ships.filter(ship => ship.position[1] < 0)) {
          shipGlyph(ctx, x + ship.position[0], y + ship.position[1], ship.size, ship.angle, ship.color, ship.flagship)
        }
        globe(ctx, { radius, ships, world: object.world.parts[0] }, x, y, centerX, centerY, object === target ? progress : 0, zoom)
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
      cloudBreach(ctx, width, height, progress, target?.world.parts[0].tint ?? '#90b5d8')
    }
    if (progress === 0) {
      tracks = orbits.filter(object => object.fleet.length)
      drawFleets(now)
    }
    if (flight || yearTween) schedule()
  }

  reduced.addEventListener('change', schedule)
  new ResizeObserver(resize).observe(canvas)
  return {
    update, setFleetMarkers, flightTo, setTilt(value) { tilt = value; schedule() },
  }
}
