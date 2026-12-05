import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publicCampaign } from './campaign.js'

const directory = fileURLToPath(new URL('../replays/planetary/', import.meta.url))
const replayIdPattern = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/

export function newReplayId() {
  return new Date().toISOString().slice(0, 19).replaceAll('-', '').replaceAll(':', '') + 'Z-' + randomUUID().slice(0, 8)
}

export async function saveReplay(id, match) {
  const file = join(directory, id + '.json')
  const pending = file + '.tmp'
  await mkdir(directory, { recursive: true })
  await writeFile(pending, JSON.stringify({ version: 1, id, ...publicCampaign(match) }), 'utf8')
  await rename(pending, file)
  return resolve(file)
}

export async function listReplays() {
  const files = await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return files.map(file => file.endsWith('.json') && file.slice(0, -5))
    .filter(id => id && replayIdPattern.test(id)).sort().reverse()
}

export async function readReplay(id) {
  if (!replayIdPattern.test(id)) return null
  try {
    return JSON.parse(await readFile(join(directory, id + '.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
