import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaign, playCampaign } from '../lib/campaign.js'
import { campaignDemo, campaignMessages } from '../lib/campaign-players.js'
import { createDecisionQueue, createLobby } from '../lib/human-lobby.js'
import { createDemo } from '../lib/players.js'

const { seats } = createDemo(3)
const wait = () => new Promise(resolve => setImmediate(resolve))

test('a 1 Planet skirmish skips imperial actions and wins at a strict metropolis majority', async () => {
  const match = createCampaign(seats.slice(0, 2), { gameType: 'planet', customPlanets: ['ganymede'], maxYears: 1 })
  const [planet] = match.board.planets
  const find = name => planet.surface.find(at => match.board.regions[at].name === name)
  const from = find('Icy Cliffs')
  const target = find('Ice Flats')
  match.openingComplete = true
  match.owners[from] = match.owners[find("Fisherman's Wharf")] = 'F1'
  match.owners[find('North Beach')] = 'F2'
  match.armies = [{ id: 'F1-A1', owner: 'F1', at: from, type: 'army' }]
  const decisions = []
  await playCampaign(match, (seat, view) => {
    decisions.push(view.stage)
    if (view.stage === 'orders') {
      assert.match(campaignMessages(view)[0].content, /strict majority/)
      return { orders: view.menu.map(({ id }) => id === 'F1-A1' && view.turn === 1
        ? { id, action: 'move', to: target } : { id, action: 'hold' }) }
    }
    return campaignDemo(seat, view)
  })
  assert.equal(match.status, 'finished', match.events.at(-1).message)
  assert.deepEqual(match.winners, ['F1'])
  assert.equal(match.owners[find('North Beach')], 'F2')
  assert.equal(match.turn, 2)
  assert.ok(match.events.find(event => event.type === 'deployments').ships.every(ship => ship.planet === planet.id))
  for (const stage of ['decree', 'preferences', 'imperialConference', 'deployment', 'briefings', 'notebook', 'sanction']) {
    assert.ok(!decisions.includes(stage), stage)
  }
  assert.throws(() => createCampaign(seats, { gameType: 'planet', conflict: 'emperor' }), /Emperor mode/)
  assert.equal(createCampaign(seats, { gameType: 'solar', planets: 4, planetsToWin: 3 }).planetsToWin, 3)
})

test('an invalid decision starts no countdown, and the first valid complete submission starts it', async () => {
  const queue = createDecisionQueue(.04)
  const views = seats.map(seat => ({ seat, stage: 'orders' }))
  const submit = view => queue.request({ view, validate: ({ result }) => {
    if (!result) throw new Error('Missing result')
    return result
  }, fallback: 'Hold' })
  const first = submit(views[0])
  const otherWorld = submit(views[0])
  const late = submit(views[1])
  const ids = queue.view('F1').tasks.map(task => task.id)
  assert.equal(queue.view('F1').deadline, null)
  assert.throws(() => queue.submit('F1', { [ids[0]]: { result: 'Move' } }), /together/)
  assert.throws(() => queue.submit('F1', { [ids[0]]: { result: 'Move' }, [ids[1]]: {} }), /Missing result/)
  assert.equal(queue.view('F1').tasks.length, 2)
  assert.equal(queue.view('F2').deadline, null)
  queue.submit('F1', Object.fromEntries(ids.map(id => [id, { result: 'Move' }])))
  assert.ok(queue.view('F2').deadline >= Date.now())
  assert.deepEqual(await first, { value: 'Move', expired: false })
  assert.deepEqual(await otherWorld, { value: 'Move', expired: false })
  assert.deepEqual(await late, { value: 'Hold', expired: true })
  assert.deepEqual(queue.waiting(), [])
  assert.equal(queue.view('F2').deadline, null)
})

for (const conflict of ['human', 'emperor']) {
  test(`${conflict} lobby assigns distinct seats and keeps human decisions and dispatches private`, async () => {
    const match = createCampaign(seats, { gameType: 'solar', conflict, planets: 2, maxYears: 2, seed: 'human-start' })
    const modelStages = new Set()
    let finished
    const lobby = createLobby('ABC123', match, { localSeats: 2, seconds: 0 }, (seat, view) => {
      modelStages.add(view.stage)
      return view.stage === 'orders' ? { orders: view.menu.map(({ id }) => ({ id, action: 'hold' })) } : campaignDemo(seat, view)
    }, complete => { finished = complete })
    const host = lobby.hostToken
    assert.throws(() => lobby.start(host), /Wait for all/)
    const { token: remote } = lobby.join()
    assert.throws(() => lobby.join(), /full/)
    assert.throws(() => lobby.start(remote), /Only the host/)
    assert.throws(() => lobby.state(remote, 'F2'), /another player/)
    lobby.start(host)
    try {
      let sent = false
      const stages = new Set()
      for (let i = 0; i < 250 && !finished; i++) {
        for (const { id } of seats) {
          const key = id === 'F3' ? remote : host
          const state = lobby.state(key, id)
          const tasks = state.tasks
          if (!tasks.length) continue
          for (const task of tasks) assert.equal(task.view.seat.id, id)
          const stage = tasks[0].view.stage
          stages.add(stage)
          if (stage === 'deployment' && id === 'F1' && !sent) {
            assert.equal(state.waiting.length, 3)
            assert.throws(() => lobby.submit(remote, 'F1', {}), /another player/)
            lobby.message(host, 'F1', tasks[0].id, 'F3', 'Terms for the remote seat.')
            assert.ok(lobby.state(remote, 'F3').match.events.some(event => event.message === 'Terms for the remote seat.'))
            assert.ok(!lobby.state(host, 'F2').match.events.some(event => event.message === 'Terms for the remote seat.'))
            assert.equal(lobby.state(host).match, null)
            sent = true
          }
          lobby.submit(key, id, Object.fromEntries(tasks.map(({ id: task, view }) => [task,
            view.stage === 'orders' ? { orders: view.menu.map(({ id }) => ({ id, action: 'hold' })) } : campaignDemo(view.seat, view),
          ])))
        }
        await wait()
      }
      assert.equal(finished?.status, 'finished', match.events.at(-1)?.message)
      assert.ok(sent && stages.has('deployment') && stages.has('sanction'))
      assert.ok(!stages.has('imperialConference') && !stages.has('notebook') && !modelStages.has('notebook'))
      if (conflict === 'emperor') {
        assert.ok(stages.has('briefings') && modelStages.has('orders'))
        assert.ok(!stages.has('orders') && !modelStages.has('deployment'))
      } else assert.ok(!stages.has('briefings') && stages.has('orders') && !modelStages.size)
    } finally {
      if (!finished) lobby.stop(host)
    }
  })
}
