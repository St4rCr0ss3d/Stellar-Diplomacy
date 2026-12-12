const tone = (from, to, duration, { delay = 0, level = .07, type = 'sine' } = {}) =>
  ({ from, to, duration, delay, level, type })

const cues = {
  enabled: [tone(520, 700, .10), tone(780, 780, .15, { delay: .075 })],
  scan: [tone(104, 178, .36, { level: .12 }), tone(410, 610, .19, { delay: .1, level: .04, type: 'triangle' })],
  lift: [tone(230, 105, .24, { type: 'triangle' })],
  order: [tone(480, 620, .075, { level: .055, type: 'triangle' })],
  locked: [tone(285, 335, .11, { type: 'triangle' }), tone(510, 510, .17, { delay: .075 })],
  deploy: [tone(108, 196, .26, { type: 'triangle' }), tone(294, 490, .26, { delay: .09, level: .05 })],
  landing: [tone(230, 72, .29, { type: 'triangle' }), tone(82, 46, .15, { delay: .13, level: .09 })],
  advance: [tone(145, 240, .13, { level: .035, type: 'triangle' })],
  battle: [tone(120, 48, .20, { type: 'triangle', level: .13 }), tone(350, 112, .12, { level: .05, type: 'sawtooth' })],
  capture: [tone(330, 330, .18), tone(440, 440, .21, { delay: .085 }), tone(550, 550, .22, { delay: .17 })],
  hazard: [tone(118, 61, .44, { type: 'triangle', level: .11 }), tone(151, 96, .33, { delay: .075, level: .05, type: 'sawtooth' })],
  victory: [tone(330, 330, .22), tone(440, 440, .25, { delay: .12 }), tone(554, 554, .28, { delay: .24 }),
    tone(660, 660, .44, { delay: .36, type: 'triangle' }), tone(440, 440, .38, { delay: .36, level: .045 })],
}

// Pick one cue for a batch of server updates to avoid a burst of stacked sounds.
const campaignCues = {
  victory: event => event.type === 'finished' && event.winners?.length,
  hazard: event => event.type === 'sandworms' || (event.type === 'tide' && event.closed?.length) || event.type === 'spores',
  capture: event => event.type === 'settlement' && (event.captures?.length || event.victories?.length),
  battle: event => (event.type === 'moves' && event.outcomes.some(({ order, result, dislodged }) =>
    dislodged || (order.action === 'move' && result === 'blocked'))) ||
    (event.type === 'missions' && event.bouncedLandings?.length),
  landing: event => event.type === 'missions' && event.landings?.length,
  deploy: event => (event.type === 'deployments' && event.ships?.some(ship => ship.planet)) || event.type === 'flagshipSalvage',
  advance: event => event.type === 'moves' && event.outcomes.some(({ result }) => result === 'advanced'),
}

export function campaignCue(events) {
  return Object.keys(campaignCues).find(cue => events.some(campaignCues[cue]))
}

export function createGameSound(Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext) {
  let context
  let output
  let enabled = false
  return {
    async setEnabled(value) {
      enabled = value && !!Audio
      try {
        if (enabled && !context) {
          context = new Audio()
          output = context.createGain()
          output.connect(context.destination)
        }
        if (enabled && context.state !== 'running') await context.resume()
      } catch { enabled = false }
      if (output) output.gain.setValueAtTime(enabled ? .65 : 0, context.currentTime)
      return enabled && context.state === 'running'
    },
    play(cue) {
      if (!enabled || context?.state !== 'running' || !cues[cue]) return
      const now = context.currentTime
      for (const { from, to, duration, delay, level, type } of cues[cue]) {
        const start = now + delay
        const end = start + duration
        const oscillator = context.createOscillator()
        const envelope = context.createGain()
        oscillator.type = type
        oscillator.frequency.setValueAtTime(from, start)
        if (to !== from) oscillator.frequency.exponentialRampToValueAtTime(to, end)
        envelope.gain.setValueAtTime(.001, start)
        envelope.gain.exponentialRampToValueAtTime(level, start + Math.min(.055, duration * .23))
        envelope.gain.exponentialRampToValueAtTime(.001, end)
        oscillator.connect(envelope).connect(output)
        oscillator.start(start)
        oscillator.stop(end)
      }
    },
  }
}
