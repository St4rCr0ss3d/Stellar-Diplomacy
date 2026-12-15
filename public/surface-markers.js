const gatewayColors = ['#34d399', '#38bdf8', '#f472b6', '#fbbf24', '#a78bfa', '#fb7185', '#2dd4bf']
const ink = '#091523'

// The orbital renderer uses these two markers when the camera dives toward a world.
export const structureIcons = {
  weaponDepot: {
    outline: 'M0-11L11 0 0 11-11 0Z', stroke: '#ff9138', width: 2.3,
    detail: 'M-4.7-4.7L4.7 4.7M4.7-4.7L-4.7 4.7', detailColor: '#fffaf2', detailWidth: 2.3,
  },
  stronghold: {
    outline: 'M0-12L11-8V0Q11 8 0 13Q-11 8 -11 0V-8Z', stroke: '#b1adff', width: 1.4,
    detail: 'M-7-5H-4V-2H-2V-6H2V-2H4V-5H7V0L5 1V5H2V2Q0-1 -2 2V5H-5V1L-7 0Z',
  },
}

const emblems = {
  ...structureIcons,
  metro: {
    outline: 'M0-13L11-6V6L0 13 -11 6V-6Z', stroke: '#ffbf50', width: 1.4,
    detail: 'M-7 5V-1L-4-3V5H-2V-5L0-8 2-5V5H4V-3L7-1V5Z',
    accent: 'M-4 7H4', accentColor: '#fff2be', accentWidth: 1,
  },
  starport: {
    outline: 'M-8-10H8L12-4V5L7 10H-7L-12 5V-4Z', stroke: '#71e0ff', width: 1.4,
    detail: 'M0-8L8 5 0 2 -8 5Z',
    accent: 'M-3 6H3', accentColor: '#f5ffff', accentWidth: 1.6,
  },
}

export function regionCenter(centers, radius) {
  const x = centers.reduce((sum, [cx]) => sum + cx, 0) / centers.length
  const y = centers.reduce((sum, [, cy]) => sum + cy, 0) / centers.length
  const apothem = radius * Math.sqrt(3) / 2
  const contains = ([cx, cy]) => Math.abs(x - cx) <= apothem
    && Math.abs(y - cy) + Math.abs(x - cx) / Math.sqrt(3) <= radius
  if (centers.some(contains)) return [x, y]

  // A concave region can have a centroid in a neighboring region. Pull it inside the nearest hex.
  const distance = ([cx, cy]) => (x - cx) ** 2 + (y - cy) ** 2
  const [cx, cy] = centers.reduce((nearest, center) => distance(center) < distance(nearest) ? center : nearest)
  const dx = x - cx
  const dy = y - cy
  const scale = .75 * Math.min(apothem / Math.abs(dx), radius / (Math.abs(dy) + Math.abs(dx) / Math.sqrt(3)))
  return [cx + dx * scale, cy + dy * scale]
}

export function gatewayPairs(pairs) {
  return Map.groupBy(pairs.flatMap(([from, to], index) => {
    const label = 'G' + (index + 1)
    const color = gatewayColors[index % gatewayColors.length]
    return [{ region: from, other: to, index, label, color }, { region: to, other: from, index, label, color }]
  }), endpoint => endpoint.region)
}

export function surfaceIcon(svg, type, [x, y], scale, { color = '#c4a7ff', label = '', count = 0 } = {}) {
  const mark = svg('g', { class: 'surface-icon', 'aria-hidden': 'true', 'data-structure': type,
    transform: 'translate(' + x + ' ' + y + ') scale(' + scale + ')' })
  const emblem = emblems[type]
  const line = (d, stroke, width) => svg('path', { d, fill: 'none', stroke, 'stroke-width': width,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  if (emblem) {
    mark.append(
      svg('path', { d: emblem.outline, fill: ink, stroke: ink, 'stroke-width': 3.5, 'stroke-linejoin': 'round' }),
      line(emblem.outline, emblem.stroke, emblem.width),
      emblem.detailWidth ? line(emblem.detail, emblem.detailColor, emblem.detailWidth)
        : svg('path', { d: emblem.detail, fill: emblem.stroke }),
    )
    if (emblem.accent) mark.append(line(emblem.accent, emblem.accentColor, emblem.accentWidth))
  } else if (type === 'gateway') {
    mark.append(
      svg('circle', { r: 11, fill: ink, stroke: color, 'stroke-width': 1.5 }),
      svg('circle', { r: 8.5, fill: 'none', stroke: color, 'stroke-width': .6 }),
      line('M0-13V-9M0 9V13M-13 0H-9M9 0H13', color, 2),
      svg('text', { y: 3, fill: '#ebffff', 'font-size': label.length > 2 ? 7 : 9,
        'text-anchor': 'middle', class: 'gateway-id' }, label || 'G'),
    )
  } else {
    mark.append(svg('circle', { r: 12, fill: ink, stroke: '#d9a3fa', 'stroke-width': 1.1 }),
      svg('path', { d: 'M0-8L2.7-2.7 8 0 2.7 2.7 0 8-2.7 2.7-8 0-2.7-2.7Z', fill: '#d9a3fa' }),
      svg('circle', { r: 1.8, fill: '#faf5ff' }))
  }
  if (count) mark.append(svg('text', { x: 7, y: 11, fill: '#e9f8ff', 'font-size': 9,
    stroke: '#0d1520', 'stroke-width': 3, 'paint-order': 'stroke', class: 'gateway-id' }, '×' + count))
  return mark
}

export function gatewayConnections(svg, board, planet, endpoints, sites, point, won) {
  const layer = svg('g', { class: 'gateway-links', 'aria-hidden': 'true' })
  for (const [endpoint, site] of sites) {
    const { region: id, other, index, label, color } = endpoint
    const partner = board.regions[other]
    const local = partner.planet === planet.id
    if (local && id > other) continue
    const [x1, y1] = point(site.q, site.r, site.bodyId)
    const target = local ? sites.get(endpoints.get(other).find(candidate => candidate.index === index)) : undefined
    const closed = won[planet.id] || won[partner.planet]
    const [x2, y2] = local ? point(target.q, target.r, target.bodyId) : [x1 < 350 ? 61 : 639, y1]
    const bend = Math.min(87, 15 + Math.hypot(x2 - x1, y2 - y1) * .22)
    const high = Math.min(y1, y2) < 94 ? bend : -bend
    const path = 'M' + x1 + ' ' + y1 + 'Q' + ((x1 + x2) / 2) + ' ' + ((y1 + y2) / 2 + high) + ' ' + x2 + ' ' + y2
    const route = svg('g', { 'data-gateway-pair': label, opacity: closed ? .43 : 1 })
    route.append(svg('path', { d: path, fill: 'none', stroke: '#080f18', 'stroke-width': 5, 'stroke-opacity': .74 }),
      svg('path', { d: path, fill: 'none', stroke: color, 'stroke-width': 2.2,
        'stroke-dasharray': '6 4', 'stroke-linecap': 'round' }))
    if (!local) {
      const destination = board.planets.find(world => world.id === partner.planet).name
      route.append(svg('rect', { x: x2 - 48, y: y2 - 9, width: 96, height: 18, rx: 4, 'data-order-target': other, class: 'gateway-drop',
        fill: '#0e1825', stroke: color, 'stroke-opacity': .65 }),
      svg('text', { x: x2, y: y2 + 3.4, fill: '#edf4fc', 'text-anchor': 'middle',
        'font-size': 10.5, class: 'gateway-id' }, label + ' · ' + destination))
    }
    layer.append(route)
  }
  return layer
}
