const gatewayColors = ['#34d399', '#38bdf8', '#f472b6', '#fbbf24', '#a78bfa', '#fb7185', '#2dd4bf']
const symbolColors = { metro: '#f7bb58', starport: '#7ddfff', gateway: '#c4a7ff', special: '#d9a3fa' }

// Planet Maker v3 draws these same silhouettes on its canvas.
export const structureIcons = {
  weaponDepot: {
    outline: 'M0-10L10 0 0 10-10 0Z', detail: 'M-4.5-4.5L4.5 4.5M4.5-4.5L-4.5 4.5',
    fill: '#0b0f19eb', stroke: '#fb923c', detailColor: '#ffedd5', detailWidth: 2,
  },
  stronghold: {
    outline: 'M0-10L8.5-6V1.5Q8.5 7.5 0 10.5Q-8.5 7.5-8.5 1.5V-6Z', detail: 'M-3.5 1L0-3 3.5 1M0-3V5',
    fill: '#1e1b4beb', stroke: '#818cf8', detailColor: '#e0e7ff', detailWidth: 1.8,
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

export function surfaceIcon(svg, type, [x, y], scale, { color = symbolColors[type], label = '', count = 0 } = {}) {
  const mark = svg('g', { class: 'surface-icon', 'aria-hidden': 'true',
    transform: 'translate(' + x + ' ' + y + ') scale(' + scale + ')' })
  const structure = structureIcons[type]
  if (structure) {
    mark.append(
      svg('path', { d: structure.outline, fill: structure.fill, stroke: structure.stroke, 'stroke-width': 2.2 }),
      svg('path', { d: structure.detail, fill: 'none', stroke: structure.detailColor, 'stroke-width': structure.detailWidth,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    )
    return mark
  }
  mark.append(svg('circle', { r: 12, fill: '#0d1520', stroke: color,
    'stroke-opacity': type === 'gateway' ? 1 : .78, 'stroke-width': type === 'gateway' ? 1.8 : 1.1 }))

  if (type === 'metro') {
    mark.append(svg('path', { d: 'M-8 5V2Q-8-4 0-4Q8-4 8 2V5Z', fill: color }),
      svg('path', { d: 'M0-8V1M-5 3H5', fill: 'none', stroke: '#fff1c6', 'stroke-width': 1.6, 'stroke-linecap': 'round' }))
  } else if (type === 'starport') {
    mark.append(svg('circle', { r: 7.7, fill: 'none', stroke: color, 'stroke-width': 1.1, 'stroke-opacity': .75 }),
      svg('path', { d: 'M0-10V-7.8M10 0H7.8M0 10V7.8M-10 0H-7.8', stroke: color, 'stroke-width': 1.6 }),
      svg('path', { d: 'M0-5L4.6 4 0 2.4-4.6 4Z', fill: '#d9f5ff' }))
  } else if (type === 'gateway') {
    mark.append(svg('text', { y: 3.2, fill: color, 'font-size': label.length > 2 ? 8 : 10,
      'text-anchor': 'middle', class: 'gateway-id' }, label || 'G'))
  } else {
    mark.append(svg('path', { d: 'M0-8L2.7-2.7 8 0 2.7 2.7 0 8-2.7 2.7-8 0-2.7-2.7Z', fill: color }),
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
