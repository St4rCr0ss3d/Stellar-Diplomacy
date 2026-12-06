import { readFile } from 'node:fs/promises'
import { campaignDemo, campaignMessages, campaignSchema } from './campaign-players.js'
import { factions, integer } from './game.js'
import { requestCliReply, requestHttpReply, validateModelProvider } from './providers.js'

export function createSeats(names) {
  integer(names.length, 'Seats', 2, 6)
  return names.map((player, index) => ({ id: `F${index + 1}`, ...factions[index], player }))
}

export async function loadPlayers(path) {
  const { defaults = {}, seats } = JSON.parse(await readFile(path, 'utf8'))
  if (!Array.isArray(seats)) throw new Error('Config needs a seats array.')
  const configs = seats.map((seat, index) => {
    const config = { ...defaults, ...seat, name: seat?.name ?? `Model ${index + 1}` }
    if (typeof config.name !== 'string' || !config.name.trim() || config.name.length > 60) {
      throw new Error('Player names must have 1 to 60 characters.')
    }
    if (config.apiKeyEnv !== undefined && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.apiKeyEnv)) {
      throw new Error(`${config.name} has an invalid API key environment variable name.`)
    }
    config.timeoutMs = integer(config.timeoutMs ?? 180000, 'Model timeout in ms', 1000, 1800000)
    validateModelProvider(config)
    return config
  })
  const players = createSeats(configs.map(config => config.name))
  const byId = new Map(players.map((seat, index) => [seat.id, configs[index]]))
  return {
    seats: players,
    async decide(seat, view, error, signal) {
      const config = byId.get(seat.id)
      if (!config) throw new Error('No model is configured for faction ' + seat.id + '.')
      const timeout = AbortSignal.timeout(config.timeoutMs)
      const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
      const http = !config.provider || config.provider === 'http'
      const schemaMode = http && config.jsonMode === 'schema'
      const cliSchema = config.provider === 'codex' && ['imperialConference', 'conference', 'briefings'].includes(view.stage)
      const indexedOrders = schemaMode && view.stage === 'orders'
      const messages = campaignMessages(view, error, config.cachePrompt, schemaMode)
      const schema = schemaMode || cliSchema ? campaignSchema(view) : undefined
      let answer
      try {
        answer = http ? await requestHttpReply(config, messages, deadline, undefined, schema)
          : await requestCliReply(config, messages, deadline, undefined, schema)
      } catch (failure) {
        signal?.throwIfAborted()
        if (timeout.aborted) throw new Error(`${config.name} timed out waiting for its model.`)
        throw new Error(`${config.name} model request failed. ${failure.message}`)
      }
      try {
        const reply = JSON.parse(answer?.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '') ?? '')
        if (!indexedOrders) return reply
        const orders = Object.entries(reply.orders).map(([id, choice]) => ({
          id, ...view.menu.find(unit => unit.id === id)?.options[choice],
        }))
        return { ...reply, orders }
      } catch {
        return null
      }
    },
  }
}

export function createDemo(count = 4) {
  integer(count, 'Seats', 2, 6)
  return { seats: createSeats(Array(count).fill('Scripted')), decide: campaignDemo }
}
