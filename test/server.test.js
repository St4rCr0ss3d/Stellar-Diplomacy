import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))

function startServer(t, env, args = []) {
  const child = spawn(process.execPath, ['server.js', '--host', '127.0.0.1', '--port', '0', ...args], {
    cwd, env: { ...process.env, PUBLIC_HUMAN_ONLY: '', PUBLIC_ORIGIN: '', RENDER_EXTERNAL_URL: '', ...env },
  })
  t.after(() => { child.kill() })
  return new Promise((resolve, reject) => {
    let output = ''
    let errors = ''
    child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk })
    child.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk
      const port = /http:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1]
      if (port) resolve(Number(port))
    })
    child.once('error', reject)
    child.once('exit', code => reject(new Error(`Server exited with code ${code}. ${errors}`)))
  })
}

function send(port, path, { host = `127.0.0.1:${port}`, origin, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { Host: host }
    if (origin) headers.Origin = origin
    if (token) headers.Authorization = 'Bearer ' + token
    if (body) headers['Content-Type'] = 'application/json'
    const req = request({ hostname: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers }, res => {
      let content = ''
      res.setEncoding('utf8').on('data', chunk => { content += chunk })
      res.on('end', () => {
        const data = res.headers['content-type']?.includes('application/json') ? JSON.parse(content) : content
        resolve({ status: res.statusCode, data })
      })
      res.on('error', reject)
    })
    req.setTimeout(3000, () => req.destroy(new Error('Server request timed out.')))
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

test('public hosting accepts the configured HTTPS origin and supports human lobby play only', { timeout: 10000 }, async t => {
  const host = 'stellar-test.onrender.com'
  const origin = `https://${host}`
  const custom = 'https://stellar.example'
  const port = await startServer(t, { PUBLIC_HUMAN_ONLY: 'true', RENDER_EXTERNAL_URL: origin, PUBLIC_ORIGIN: custom },
    ['--config', 'unused-model-config.json'])
  const online = { host, origin }
  assert.equal((await send(port, '/', { host })).status, 200)
  assert.equal((await send(port, '/unit-art.js', { host })).status, 200)
  assert.equal((await send(port, '/surface-zoom.js', { host })).status, 200)
  assert.equal((await send(port, '/', { host: 'unexpected.example' })).status, 403)
  assert.equal((await send(port, '/api/setup', { host, origin: 'https://unexpected.example' })).status, 403)
  assert.equal((await send(port, '/api/setup', { host: 'stellar.example', origin: custom })).data.publicUrl, custom)
  const { data: setup } = await send(port, '/api/setup', online)
  assert.equal(setup.configured, null)
  assert.equal(setup.publicUrl, origin)
  assert.equal(setup.preview.conflict, 'human')
  assert.deepEqual(setup.replays, [])
  assert.equal(setup.lanAddresses, undefined)

  const game = { conflict: 'human', gameType: 'planet', seats: 2, localSeats: 1, countdown: 0 }
  assert.equal((await send(port, '/api/lobbies', { ...online, body: { ...game, conflict: 'emperor' } })).status, 400)
  assert.equal((await send(port, '/api/preview', { ...online, body: { ...game, conflict: 'agentic' } })).status, 400)
  assert.equal((await send(port, '/api/planetary/match', { ...online, body: { mode: 'demo', seats: 2 } })).status, 403)
  assert.equal((await send(port, '/api/match', online)).status, 403)
  assert.equal((await send(port, '/api/stop', { ...online, body: {} })).status, 403)
  assert.equal((await send(port, '/api/custom-planets/import', { ...online, body: {} })).status, 403)
  assert.equal((await send(port, '/api/preview', { ...online, body: game })).status, 200)

  const created = await send(port, '/api/lobbies', { ...online, body: game })
  assert.equal(created.status, 201)
  const { code, token: hostToken } = created.data
  const path = '/api/lobbies/' + code
  const joined = await send(port, path + '/join', { ...online, body: {} })
  assert.equal(joined.status, 200)
  const guestToken = joined.data.token
  assert.notEqual(guestToken, hostToken)
  assert.equal((await send(port, path + '/start', { ...online, token: guestToken, body: {} })).status, 400)
  assert.equal((await send(port, path + '/start', { ...online, token: hostToken, body: {} })).status, 200)
  const guest = await send(port, path + '?seat=F2', { ...online, token: guestToken })
  assert.equal(guest.data.status, 'running')
  assert.deepEqual(guest.data.allowed, ['F2'])
  assert.equal((await send(port, path + '/message', { ...online, token: guestToken,
    body: { seat: 'F2', to: 'F1', message: 'Private dispatch.' } })).status, 200)
  const inbox = await send(port, path + '?seat=F1', { ...online, token: hostToken })
  assert.ok(inbox.data.match.events.some(event => event.type === 'message' && !event.planet && event.message === 'Private dispatch.'))
  assert.equal((await send(port, path + '?seat=F1', { ...online, token: guestToken })).status, 400)
})

test('local hosting keeps the LAN address check when public mode is off', { timeout: 10000 }, async t => {
  const port = await startServer(t, {})
  assert.equal((await send(port, '/api/setup')).status, 200)
  assert.equal((await send(port, '/api/setup', { host: 'stellar-test.onrender.com' })).status, 403)
  assert.deepEqual(await send(port, '/api/match'), { status: 200, data: null })
})
