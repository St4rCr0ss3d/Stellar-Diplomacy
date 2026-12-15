// Shared by the tactical SVG, order controls and the orbiting canvas fleet.
// Paths use a 100-unit square centered at the origin, with ships pointing up.
const designs = {
  ship: [
    'M0-45L9-21 11-9 38 16 41 31 14 22 11 34 5 34 0 28 -5 34 -11 34 -14 22 -41 31 -38 16 -11-9 -9-21Z',
    'M0-43L-9-10 -5 11 0 4 5 11 9-10ZM-38 17L-13 4 -11-7ZM38 17L13 4 11-7Z',
    'M0-42L10-8 14 21 6 27 0 18ZM-39 28L-14 14 -14 22ZM39 28L14 14 14 22Z',
    'M0-26L5-10 0-4 -5-10ZM-13-6L-9 9 -14 23 -19 19ZM13-6L9 9 14 23 19 19ZM-11 27H11L9 33H-9Z',
    'M-10 32H-3L-5 42H-8ZM10 32H3L5 42H8Z',
  ],
  flagship: [
    'M0-46L13-21 13-7 20 0 23-19 30-29 38-10 43 29 30 23 24 21 19 34 10 30 7 39 -7 39 -10 30 -19 34 -24 21 -30 23 -43 29 -38-10 -30-29 -23-19 -20 0 -13-7 -13-21Z',
    'M0-43L-11-20 -11-4 0-14 11-4 11-20ZM-30-26L-36-7 -30 11 -24-14ZM30-26L36-7 30 11 24-14Z',
    'M0-43L12-20 12 7 0 24ZM-41 26L-31 9 -29-24 -37-8ZM41 26L31 9 29-24 37-8ZM-22 17L0 26 22 17 17 32 0 28 -17 32Z',
    'M0-19L10-1 0 14 -10-1ZM-22-4L-20 17 -12 24 -15-7ZM22-4L20 17 12 24 15-7ZM-10 29L0 32 10 29 7 38H-7Z',
    'M0-11L4-1 0 6 -4-1ZM-6 35H6L4 44H-4ZM-21 30L-13 28 -14 37 -18 39ZM21 30L13 28 14 37 18 39Z',
  ],
  army: [
    'M-44 1L-37-9 -26-9 -20-23 -15-23 -15-28 -2-28 -2-23 8-23 15-18 36-18 38-21 47-21 47-10 13-10 13-5 27-5 43 5 43 16 32 28 -33 28 -44 17Z',
    'M-22-10L-18-21 7-21 13-17 -12-17 -15-10ZM-41 1L-36-7 -26-7 -19-1 25-3 37 4 -39 4ZM15-17H45V-14H15Z',
    'M-41 5H40V17L31 26H-31L-42 16ZM-5-15H12V-5H-10Z',
    'M-38 9H37V15L30 23H-30L-38 15ZM-24-7H9V-3H-19ZM-36-3H-27V1H-36Z',
    'M-16-15H-6L-9-10H-18ZM27 0L35 4H24Z',
  ],
  walker: [
    'M-31-25L-24-36 -12-40 14-37 29-23 32-11 27-7 45-7 45 1 19 1 14 5 24 13 24 18 18 26 27 36 37 36 43 41 43 44 20 44 6 29 6 22 12 16 0 10 -10 25 -26 25 -33 36 -26 40 -26 44 -44 44 -45 38 -34 16 -18 13 -14 5 -27 0 -27-6 -38-6 -38-21 -31-21Z',
    'M-30-24L-23-35 -12-39 14-36 22-28 -12-31 -21-18ZM-36-19H-29V-13H-36ZM16-5H44V-2H16ZM-34 17L-14 14 -11 17 -34 21ZM5 8L19 14 14 15ZM16 28L26 37 21 37 11 28Z',
    'M-36-12H-27V-7H-36ZM-26-17L-9-9 22-11 13 4 -8 6 -26-1ZM-11 6L0 9 -11 24 -27 24 -22 20ZM11 17L21 16 15 25 9 25ZM8 28L22 39 39 40 42 43 20 43ZM-32 24L-40 41 -28 42 -34 37 -26 24Z',
    'M-7-29L15-27 26-16 4-17ZM-25-23L-19-26 -19-15 -25-13ZM-14-10L-7-7 11-8 8-3 -10-3ZM-30-21L-26-20 -27-6 -31-7ZM-15 3L-1 6 -5 12 -17 9ZM-24 18H-16V21H-24ZM10 22L15 17 20 19 16 25 11 25Z',
    'M4-25L14-24 19-20 8-21ZM23-4H33V-2H23Z',
  ],
}

export function unitBody(svg, kind, color) {
  const [hull, highlight, shadow, inset, light] = designs[kind]
  const group = svg('g', { transform: 'scale(.24)' })
  group.append(
    svg('path', { d: hull, fill: color, stroke: '#060e19', 'stroke-width': 6, 'stroke-linejoin': 'round', 'paint-order': 'stroke' }),
    svg('path', { d: highlight, fill: '#ffffff70' }),
    svg('path', { d: shadow, fill: '#05142657' }),
    svg('path', { d: inset, fill: '#0c1c2c' }),
    svg('path', { d: light, fill: kind === 'flagship' ? '#ffda8e' : '#e3fbff' }),
  )
  if (kind === 'army') {
    for (const cx of [-26, -13, 0, 13, 26]) group.append(svg('circle', { cx, cy: 15.5, r: 4.2, fill: color }))
  }
  return group
}

const shipPaths = new Map()
export function shipGlyph(ctx, x, y, size, angle, color, flagship = false, shadow = false) {
  const kind = flagship ? 'flagship' : 'ship'
  if (!shipPaths.has(kind)) shipPaths.set(kind, designs[kind].map(d => new Path2D(d)))
  const [hull, highlight, shade, inset, light] = shipPaths.get(kind)
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle + Math.PI / 2)
  ctx.scale(size / 44, size / 44)
  if (!shadow) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = 12
    ctx.strokeStyle = '#060e19'
    ctx.stroke(hull)
  }
  ctx.fillStyle = color
  ctx.fill(hull)
  if (!shadow) {
    ctx.fillStyle = '#ffffff70'
    ctx.fill(highlight)
    ctx.fillStyle = '#05142657'
    ctx.fill(shade)
    ctx.fillStyle = '#0c1c2c'
    ctx.fill(inset)
    ctx.fillStyle = flagship ? '#ffda8e' : '#e3fbff'
    ctx.fill(light)
  }
  ctx.restore()
}
