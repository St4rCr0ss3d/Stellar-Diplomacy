import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const root = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'AphelionAccord')
if (!root) throw new Error('The Windows local model launcher needs LOCALAPPDATA.')

const models = {
  '4b': 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  '3b': 'qwen2.5-3b-instruct-q4_k_m.gguf',
}
const size = process.argv[2] ?? '4b'
if (!Object.hasOwn(models, size)) throw new Error('Choose 3b or 4b for the local model.')

const executable = join(root, 'llama.cpp', 'llama-server.exe')
const model = join(root, 'models', models[size])
for (const file of [executable, model]) {
  if (!existsSync(file)) throw new Error('Missing local model component: ' + file)
}

const server = spawn(executable, [
  '--model', model, '--alias', `aphelion-qwen-${size}`,
  '--host', '127.0.0.1', '--port', '8081', '--no-ui',
  '--ctx-size', '32768', '--parallel', '1',
  '--threads-batch', '8', '--batch-size', '512', '--ubatch-size', '128',
  '--n-gpu-layers', '0', '--flash-attn', 'on',
  '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0',
  '--temp', '0.35', '--n-predict', '2048',
], { stdio: 'inherit', windowsHide: true })

server.once('error', error => {
  console.error('Could not start llama.cpp:', error.message)
  process.exitCode = 1
})
server.once('exit', (code, signal) => {
  process.exitCode = signal ? 1 : code ?? 1
})
