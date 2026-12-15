import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { networkInterfaces } from 'node:os'
import { createHash, randomBytes } from 'node:crypto'
import { createDemo, loadPlayers } from './lib/players.js'
import { createCampaign, playCampaign, publicCampaign } from './lib/campaign.js'
import { listReplays, newReplayId, readReplay, saveReplay } from './lib/replays.js'
import { factions, integer } from './lib/game.js'
import { listCustomPlanets, preparePlanetImport } from './lib/custom-planets.js'
import { createLobby } from './lib/human-lobby.js'

const { values } = parseArgs({ options: {
  config: { type: 'string' }, port: { type: 'string' }, planets: { type: 'string' },
  host: { type: 'string' },
  'custom-planet': { type: 'string', multiple: true },
} })
const publicHumanOnly = ['1', 'true'].includes(process.env.PUBLIC_HUMAN_ONLY?.trim().toLowerCase())
const publicOrigins = new Map()
if (publicHumanOnly) {
  const urls = [process.env.RENDER_EXTERNAL_URL, process.env.PUBLIC_ORIGIN].filter(Boolean)
  for (const value of urls) {
    const url = URL.canParse(value) ? new URL(value) : null
    if (url?.protocol !== 'https:' || url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
      throw new Error('Public human play requires an HTTPS origin such as https://your-game.onrender.com.')
    }
    publicOrigins.set(url.host, url.origin)
  }
  if (!publicOrigins.size) throw new Error('Set PUBLIC_ORIGIN to your HTTPS game URL to enable public human play.')
}
const configured = !publicHumanOnly && values.config ? await loadPlayers(values.config) : null
const port = integer(Number(values.port ?? process.env.PORT ?? 3210), 'Port', 0, 65535)
const bindAddress = values.host ?? '0.0.0.0'
const loopback = address => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
const privateAddress = address => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address?.replace(/^::ffff:/, ''))
const lanAddresses = [...new Set(Object.values(networkInterfaces()).flat().filter(({ family, address }) =>
  family === 'IPv4' && privateAddress(address) && (bindAddress === '0.0.0.0' || bindAddress === address)).map(({ address }) => address))]
const campaignDefaults = {
  ...(values.planets === undefined ? {} : { planets: Number(values.planets) }),
  ...(values['custom-planet'] ? { customPlanets: values['custom-planet'] } : {}),
}
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/clockwork.js', ['clockwork.js', 'text/javascript; charset=utf-8']],
  ['/human-orders.js', ['human-orders.js', 'text/javascript; charset=utf-8']],
  ['/order-map.js', ['order-map.js', 'text/javascript; charset=utf-8']],
  ['/surface-zoom.js', ['surface-zoom.js', 'text/javascript; charset=utf-8']],
  ['/game-sound.js', ['game-sound.js', 'text/javascript; charset=utf-8']],
  ['/orrery.js', ['orrery.js', 'text/javascript; charset=utf-8']],
  ['/unit-art.js', ['unit-art.js', 'text/javascript; charset=utf-8']],
  ['/terrain.js', ['terrain.js', 'text/javascript; charset=utf-8']],
  ['/surface-markers.js', ['surface-markers.js', 'text/javascript; charset=utf-8']],
  ['/orrery-starfield.png', ['orrery-starfield.png', 'image/png']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
])
let active
const lobbies = new Map()
const importedPlanets = new Map()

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
    if (size > 131072) throw new Error('Request body is too large.')
    buffers.push(buffer)
  }
  const body = JSON.parse(Buffer.concat(buffers).toString('utf8'))
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Send a JSON object.')
  return body
}

function playersFor(body) {
  if (publicHumanOnly && body.conflict !== 'human') throw new Error('This server only supports human lobbies.')
  const mode = body.conflict === 'agentic' || body.conflict === 'emperor' ? 'models' : body.mode
  if (body.conflict === 'human' || mode === 'demo') return createDemo(body.seats)
  if (mode !== 'models') throw new Error('Choose scripted players or configured models.')
  if (!configured) throw new Error('Start the server with a model config first.')
  const count = integer(body.seats ?? configured.seats.length, 'Configured factions', 2, configured.seats.length)
  return { seats: configured.seats.slice(0, count), decide: configured.decide }
}

function storeReplay(id, match, onError = error => console.error(error.message)) {
  return saveReplay(id, match).catch(onError)
}

const server = createServer(async (request, response) => {
  const host = request.headers.host?.toLowerCase()
  const publicOrigin = publicOrigins.get(host)
  const local = loopback(request.socket.remoteAddress)
  const trustedLan = (local || privateAddress(request.socket.remoteAddress))
    && ['127.0.0.1', 'localhost', ...lanAddresses].some(address => host === `${address}:${server.address().port}`)
  const allowedOrigin = publicHumanOnly ? publicOrigin : trustedLan && `http://${host}`
  if (!allowedOrigin || (request.headers.origin && request.headers.origin !== allowedOrigin)) {
    return json(response, 403, { error: publicHumanOnly ? 'Open the game at its configured public HTTPS address.'
      : 'Open the game at the host’s local or LAN address.' })
  }
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'")
  try {
    const url = new URL(request.url, allowedOrigin)
    const route = url.pathname.replace(/^\/api\/planetary\//, '/api/')
    const method = request.method
    if (publicHumanOnly && (route === '/api/match' || route === '/api/stop')) {
      return json(response, 403, { error: 'Agentic matches are disabled on this server.' })
    }
    if (method === 'GET' && (route === '/planetary' || route === '/planetary/')) {
      response.writeHead(302, { Location: '/' + url.search })
      return response.end()
    }
    if (method === 'GET' && route === '/planet-maker') {
      const content = await readFile(new URL('./Planet%20Maker/Planet%20Maker%20v3.html', import.meta.url))
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'" })
      return response.end(content)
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
        ? presetMaps.reduce((sum, id) => sum + (customPlanets.find(planet => planet.id === id)?.maxStartingFactions ?? 0), 0)
        : factions.length
      const count = Math.max(2, Math.min(configured?.seats.length ?? 4, customCapacity))
      const seats = configured?.seats.slice(0, count) ?? createDemo(count).seats
      const preview = publicCampaign(createCampaign(seats, { seed: 'first-frontier', ...campaignDefaults,
        ...(publicHumanOnly ? { conflict: 'human' } : {}) }))
      return json(response, 200, {
        configured: configured?.seats ?? null, factionNames: factions.map(faction => faction.name),
        replays: publicHumanOnly ? [] : await listReplays(), customPlanets, campaignDefaults, preview,
        ...(publicOrigin ? { publicUrl: publicOrigin } : {
          lanAddresses: lanAddresses.map(address => `http://${address}:${server.address().port}/`),
        }),
      })
    }
    if (method === 'POST' && route === '/api/custom-planets/import') {
      if (publicHumanOnly || !local) return json(response, 403, { error: 'Import maps on a local Stellar Diplomacy server.' })
      const body = await readBody(request)
      const id = 'import-' + createHash('sha256').update(JSON.stringify(body)).digest('hex')
      const { source, entry } = preparePlanetImport(body, id)
      importedPlanets.set(id, source)
      return json(response, 201, entry)
    }
    if (method === 'POST' && route === '/api/preview') {
      const body = await readBody(request)
      const { seats } = playersFor(body)
      return json(response, 200, publicCampaign(createCampaign(seats, { ...campaignDefaults, ...body }, importedPlanets)))
    }
    if (method === 'GET' && route.startsWith('/api/replays/')) {
      if (publicHumanOnly) return json(response, 404, { error: 'Replay not found.' })
      const replay = await readReplay(route.slice('/api/replays/'.length))
      return replay ? json(response, 200, replay) : json(response, 404, { error: 'Replay not found.' })
    }
    if (method === 'POST' && route === '/api/lobbies') {
      if (!publicHumanOnly && !local) return json(response, 403, { error: 'Create the lobby on the machine running Stellar Diplomacy.' })
      const body = await readBody(request)
      if (!['human', 'emperor'].includes(body.conflict)) throw new Error('Choose a human lobby mode.')
      const { seats, decide } = playersFor(body)
      const localSeats = integer(body.localSeats, 'Pass & play seats', 1, seats.length)
      const seconds = integer(body.countdown, 'Order countdown in seconds', 0, 3600)
      const match = createCampaign(seats, { ...campaignDefaults, ...body }, importedPlanets)
      if (lobbies.size >= 32) {
        for (const [code, lobby] of lobbies) if (!['running', 'waiting'].includes(lobby.status)) lobbies.delete(code)
        if (lobbies.size >= 32) throw new Error('Close an existing lobby before creating another.')
      }
      let code
      do { code = randomBytes(3).toString('hex').toUpperCase() } while (lobbies.has(code))
      const id = publicHumanOnly ? null : newReplayId()
      const lobby = createLobby(code, match, { localSeats, seconds }, decide, completed => id && storeReplay(id, {
        ...completed, events: completed.events.filter(event => event.type !== 'message' || event.to === 'all'),
      }))
      lobbies.set(code, lobby)
      return json(response, 201, { code, token: lobby.hostToken })
    }
    const lobbyRoute = /^\/api\/lobbies\/([a-f\d]{6})(?:\/(join|leave|start|orders|message|stop))?$/.exec(route.toLowerCase())
    if (lobbyRoute) {
      const [, code, action] = lobbyRoute
      const lobby = lobbies.get(code.toUpperCase())
      if (!lobby) return json(response, 404, { error: 'Lobby code not found.' })
      const key = request.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1]
      if (method === 'GET' && !action) {
        return json(response, 200, lobby.state(key, url.searchParams.get('seat'), Math.max(0, Number(url.searchParams.get('after')) || 0)))
      }
      if (method === 'POST' && action) {
        const body = await readBody(request)
        if (action === 'join') return json(response, 200, lobby.join())
        if (action === 'leave') lobby.leave(key)
        if (action === 'start') lobby.start(key)
        if (action === 'stop') lobby.stop(key)
        if (action === 'orders') lobby.submit(key, body.seat, body.answers)
        if (action === 'message') lobby.message(key, body.seat, body.task, body.to, body.message)
        return json(response, 200, { ok: true })
      }
    }
    if (method === 'GET' && route === '/api/match') {
      const after = url.searchParams.get('id') === active?.id ? Math.max(0, Number(url.searchParams.get('after')) || 0) : 0
      return json(response, 200, active ? { id: active.id, ...publicCampaign(active.match, after), saveError: active.saveError } : null)
    }
    if (method === 'POST' && route === '/api/match') {
      if (!local) return json(response, 403, { error: 'Launch agentic matches on the host machine.' })
      const body = await readBody(request)
      if (body.conflict && body.conflict !== 'agentic') throw new Error('Create a lobby for human play.')
      if (active?.match.status === 'running') {
        return json(response, 409, { error: 'A match is already running.' })
      }
      const { seats, decide } = playersFor(body)
      const match = createCampaign(seats, { ...campaignDefaults, ...body }, importedPlanets)
      const run = { id: newReplayId(), match, controller: new AbortController() }
      active = run
      void playCampaign(match, decide, { signal: run.controller.signal })
        .then(() => storeReplay(run.id, match, error => {
          run.saveError = 'The replay could not be saved to disk.'
          console.error(error.message)
        }))
      return json(response, 201, { id: run.id, ...publicCampaign(match) })
    }
    if (method === 'POST' && route === '/api/stop') {
      if (!local) return json(response, 403, { error: 'Stop agentic matches on the host machine.' })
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

server.listen(port, bindAddress, () => {
  const addresses = [...(bindAddress === '0.0.0.0' || bindAddress === '127.0.0.1' ? ['127.0.0.1'] : []), ...lanAddresses]
  console.log(`Stellar Diplomacy · ${addresses.map(address => `http://${address}:${server.address().port}`).join(' · ')}`)
  if (publicHumanOnly) console.log(`Public human play · ${[...publicOrigins.values()].join(' · ')}`)
})
