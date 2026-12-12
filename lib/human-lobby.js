import { randomBytes } from 'node:crypto'
import { playCampaign, publicCampaign } from './campaign.js'

const timedStages = new Set(['orders', 'deployment', 'sanction'])

export function createDecisionQueue(seconds, signal) {
  const pending = new Map()
  let serial = 0
  let deadline = null
  let timer

  function clearTimer() {
    clearTimeout(timer)
    deadline = null
  }

  function finish(entries, expired = false) {
    for (const { entry, value } of entries) {
      pending.delete(entry.id)
      entry.resolve({ value, expired })
    }
    if (!pending.size) clearTimer()
  }

  function expire() {
    finish([...pending.values()].map(entry => ({ entry, value: entry.fallback })), true)
  }

  signal?.addEventListener('abort', () => {
    clearTimer()
    for (const entry of pending.values()) entry.reject(signal.reason)
    pending.clear()
  }, { once: true })

  const forSeat = seat => [...pending.values()].filter(entry => entry.view.seat.id === seat)

  return {
    request({ view, validate, fallback, send, targets }) {
      signal?.throwIfAborted()
      return new Promise((resolve, reject) => {
        const id = String(++serial)
        pending.set(id, { id, view, validate, fallback, send, targets, resolve, reject })
      })
    },
    waiting: () => [...new Set([...pending.values()].map(entry => entry.view.seat.id))],
    view(seat) {
      return { deadline, tasks: forSeat(seat).map(({ id, view, send, targets }) => ({ id, view, chat: !!send, targets })) }
    },
    submit(seat, answers) {
      if (deadline !== null && Date.now() >= deadline) expire()
      const entries = forSeat(seat)
      if (!entries.length) throw new Error('These orders are no longer open.')
      if (!answers || typeof answers !== 'object' || Array.isArray(answers) || Object.keys(answers).length !== entries.length) {
        throw new Error('Submit all decisions for this faction together.')
      }
      const prepared = entries.map(entry => {
        const answer = Object.hasOwn(answers, entry.id) ? answers[entry.id] : null
        if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new Error('Submit a valid reply for every decision.')
        return { entry, value: entry.validate(answer) }
      })
      const timed = timedStages.has(entries[0].view.stage)
      finish(prepared)
      if (timed && seconds && pending.size && deadline === null) {
        deadline = Date.now() + seconds * 1000
        timer = setTimeout(expire, seconds * 1000)
      }
    },
    message(seat, id, to, text) {
      if (deadline !== null && Date.now() >= deadline) expire()
      const entry = pending.get(id)
      if (entry?.view.seat.id !== seat || !entry.send) throw new Error('Deliberation is closed for this decision.')
      entry.send(to, text)
    },
  }
}

const token = () => randomBytes(24).toString('base64url')

export function createLobby(code, match, { localSeats, seconds }, decide, onFinished) {
  const hostToken = token()
  const controller = new AbortController()
  const queue = createDecisionQueue(seconds, controller.signal)
  const seats = match.seats.map((seat, index) => ({ ...seat, local: index < localSeats, token: index < localSeats ? hostToken : null }))
  let started = false
  let closed = false
  let sendSystemMessage

  function authorize(key) {
    if (!key || !seats.some(seat => seat.token === key)) throw new Error('This lobby session is invalid. Rejoin with the lobby code.')
    return seats.filter(seat => seat.token === key).map(seat => seat.id)
  }

  function selectedSeat(key, id) {
    const allowed = authorize(key)
    if (!allowed.includes(id)) throw new Error('This seat belongs to another player.')
    return id
  }

  function hostOnly(key) {
    if (key !== hostToken) throw new Error('Only the host can do that.')
  }

  return {
    hostToken,
    get status() { return closed ? 'closed' : started ? match.status : 'waiting' },
    join() {
      if (started || closed) throw new Error('This lobby has already started or closed.')
      const seat = seats.find(candidate => !candidate.token)
      if (!seat) throw new Error('This lobby is full.')
      seat.token = token()
      return { code, token: seat.token }
    },
    leave(key) {
      authorize(key)
      if (started || key === hostToken) return
      const seat = seats.find(candidate => candidate.token === key)
      seat.token = null
    },
    state(key, id, after = 0) {
      const allowed = authorize(key)
      const seat = id ? selectedSeat(key, id) : null
      const { deadline, tasks } = queue.view(seat)
      return {
        code, host: key === hostToken, status: this.status, gameType: match.gameType, conflict: match.conflict, seconds,
        phase: started ? match.phase : null, allowed, waiting: queue.waiting(), deadline, now: Date.now(), tasks,
        seats: seats.map(({ id: faction, name, color, local, token: occupied }) => ({ id: faction, name, color, local, ready: !!occupied })),
        match: seat && started ? visibleCampaign(match, seat, after) : null,
      }
    },
    start(key) {
      hostOnly(key)
      if (started || closed) throw new Error('This lobby has already started or closed.')
      if (seats.some(seat => !seat.token)) throw new Error('Wait for all remote seats to join.')
      started = true
      const human = { ...queue, openSystemDiplomacy(send) { sendSystemMessage = send } }
      void playCampaign(match, decide, { signal: controller.signal, human }).then(onFinished)
    },
    stop(key) {
      hostOnly(key)
      closed = true
      controller.abort()
    },
    submit(key, id, answers) { queue.submit(selectedSeat(key, id), answers) },
    message(key, id, task, to, message) {
      const seat = selectedSeat(key, id)
      if (match.conflict !== 'human') return queue.message(seat, task, to, message)
      if (this.status !== 'running' || !sendSystemMessage) throw new Error('System diplomacy is closed.')
      sendSystemMessage(seat, to, message)
    },
  }
}

function visibleCampaign(match, seat, after) {
  const snapshot = publicCampaign(match, after)
  const dark = new Set(match.board.planets.filter(planet => planet.effects?.some(effect => effect.type === 'darkness')).map(planet => planet.id))
  const darkAt = at => dark.has(match.board.regions[at]?.planet)
  const visible = (unit, to) => unit.owner === seat || (!darkAt(unit.at) && !darkAt(to))
  const fleet = ships => ships.map(ship => dark.has(ship.planet) && ship.owner !== seat
    ? { id: ship.id, owner: ship.owner, planet: ship.planet, ...(ship.flagship ? { flagship: true } : {}) } : ship)
  const view = state => ({ ...state, armies: state.armies.filter(unit => visible(unit)), fleet: fleet(state.fleet) })
  snapshot.events = snapshot.events.filter(event => event.type !== 'message' || event.to === 'all' || event.from === seat || event.to === seat)
    .map(event => {
      const safe = { ...event, ...(event.snapshot ? { snapshot: view(event.snapshot) } : {}) }
      if (event.outcomes) safe.outcomes = event.outcomes.filter(({ unit, to, order }) => visible(unit, to ?? order?.to))
      if (event.type === 'missions') {
        safe.ships = event.ships.filter(ship => !dark.has(ship.planet) || ship.owner === seat)
        safe.landings = event.landings.filter(({ unit }) => visible(unit))
        safe.bouncedLandings = (event.bouncedLandings ?? []).filter(({ at, ship }) => !darkAt(at) || ship.startsWith(seat + '-'))
      }
      if (event.type === 'supply') safe.builds = event.builds.filter(unit => visible(unit))
      if (event.type === 'landingsExpired' || event.type === 'eliteTraining') safe.units = event.units.filter(unit => visible(unit))
      return safe
    })
  return view(snapshot)
}
