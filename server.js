import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { createDemo, loadPlayers } from './lib/players.js'
import { createCampaign, playCampaign, publicCampaign } from './lib/campaign.js'
import { listReplays, newReplayId, readReplay, saveReplay } from './lib/replays.js'
import { factions, integer } from './lib/game.js'
import { listCustomPlanets } from './lib/custom-planets.js'

const { values } = parseArgs({ options: {
  config: { type: 'string' }, port: { type: 'string' }, planets: { type: 'string' },
  'custom-planet': { type: 'string', multiple: true },
} })
const configured = values.config ? await loadPlayers(values.config) : null
const maxConfiguredFactions = Math.min(configured?.seats.length ?? 0, 4)
const port = integer(Number(values.port ?? process.env.PORT ?? 3210), 'Port', 0, 65535)
const campaignDefaults = {
  ...(values.planets === undefined ? {} : { planets: Number(values.planets) }),
  ...(values['custom-planet'] ? { customPlanets: values['custom-planet'] } : {}),
}
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/orrery.js', ['orrery.js', 'text/javascript; charset=utf-8']],
  ['/terrain.js', ['terrain.js', 'text/javascript; charset=utf-8']],
  ['/surface-markers.js', ['surface-markers.js', 'text/javascript; charset=utf-8']],
  ['/orrery-starfield.png', ['orrery-starfield.png', 'image/png']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
])
let active

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(data))
}

async function readBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw new Error('Use a JSON request body.')
  const buffers = []
  let size = 0
  for await (const buffer of request) {
    size += buffer.length
    if (size > 8192) throw new Error('Request body is too large.')
    buffers.push(buffer)
  }
  const body = JSON.parse(Buffer.concat(buffers).toString('utf8'))
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Send a JSON object.')
  return body
}

function playersFor(body) {
  if (body.mode === 'demo') return createDemo(body.seats)
  if (body.mode !== 'models') throw new Error('Choose scripted players or configured models.')
  if (!configured) throw new Error('Start the server with a model config first.')
  const count = integer(body.seats ?? configured.seats.length, 'Configured factions', 2, configured.seats.length)
  return { seats: configured.seats.slice(0, count), decide: configured.decide }
}

const server = createServer(async (request, response) => {
  const host = request.headers.host
  const trusted = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`]
  if (!trusted.includes(host) || (request.headers.origin && request.headers.origin !== `http://${host}`)) {
    return json(response, 403, { error: 'Open the game at its local address.' })
  }
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'")
  try {
    const url = new URL(request.url, `http://${host}`)
    const route = url.pathname.replace(/^\/api\/planetary\//, '/api/')
    const method = request.method
    if (method === 'GET' && (route === '/planetary' || route === '/planetary/')) {
      response.writeHead(302, { Location: '/' + url.search })
      return response.end()
    }
    if (method === 'GET' && staticFiles.has(route)) {
      const [file, type] = staticFiles.get(route)
      const content = await readFile(new URL(`./public/${file}`, import.meta.url))
      response.writeHead(200, { 'Content-Type': type })
      return response.end(content)
    }
    if (method === 'GET' && route === '/api/setup') {
      const customPlanets = listCustomPlanets()
      const presetMaps = campaignDefaults.customPlanets ?? []
      const customCapacity = presetMaps.length === campaignDefaults.planets
        ? presetMaps.reduce((sum, id) => sum + (customPlanets.find(planet => planet.id === id)?.maxStartingFactions ?? 4), 0)
        : 4
      const count = Math.max(2, Math.min(maxConfiguredFactions || 4, customCapacity))
      const seats = configured?.seats.slice(0, count) ?? createDemo(count).seats
      const preview = publicCampaign(createCampaign(seats, { seed: 'first-frontier', ...campaignDefaults }))
      return json(response, 200, {
        configured: configured?.seats ?? null, factionNames: factions.map(faction => faction.name),
        replays: await listReplays(), customPlanets, campaignDefaults, preview,
      })
    }
    if (method === 'POST' && route === '/api/preview') {
      const body = await readBody(request)
      const { seats } = playersFor(body)
      return json(response, 200, publicCampaign(createCampaign(seats, { ...campaignDefaults, ...body })))
    }
    if (method === 'GET' && route.startsWith('/api/replays/')) {
      const replay = await readReplay(route.slice('/api/replays/'.length))
      return replay ? json(response, 200, replay) : json(response, 404, { error: 'Replay not found.' })
    }
    if (method === 'GET' && route === '/api/match') {
      const after = url.searchParams.get('id') === active?.id ? Math.max(0, Number(url.searchParams.get('after')) || 0) : 0
      return json(response, 200, active ? { id: active.id, ...publicCampaign(active.match, after), saveError: active.saveError } : null)
    }
    if (method === 'POST' && route === '/api/match') {
      const body = await readBody(request)
      if (active?.match.status === 'running') {
        return json(response, 409, { error: 'A match is already running.' })
      }
      const { seats, decide } = playersFor(body)
      const match = createCampaign(seats, { ...campaignDefaults, ...body })
      const run = { id: newReplayId(), match, controller: new AbortController() }
      active = run
      void playCampaign(match, decide, { signal: run.controller.signal })
        .then(() => saveReplay(run.id, match))
        .catch(error => {
          run.saveError = 'The replay could not be saved to disk.'
          console.error(error.message)
        })
      return json(response, 201, { id: run.id, ...publicCampaign(match) })
    }
    if (method === 'POST' && route === '/api/stop') {
      const { id } = await readBody(request)
      if (active?.id !== id || active?.match.status !== 'running') {
        return json(response, 409, { error: 'This match is no longer running.' })
      }
      active.controller.abort()
      return json(response, 202, { stopping: true })
    }
    return json(response, 404, { error: 'Route not found.' })
  } catch (error) {
    return json(response, 400, { error: error.message })
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Aphelion Accord · http://127.0.0.1:${server.address().port}`)
})
