import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const cliNames = { codex: 'codex', antigravity: 'agy' }
const maxOutput = 2 * 1024 * 1024

function defaultExecutable(provider) {
  if (provider === 'antigravity' && process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const installed = join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')
    if (existsSync(installed)) return installed
  }
  return cliNames[provider]
}

export function validateModelProvider(config) {
  const { provider = 'http', model, executable, endpoint, name, jsonMode } = config
  if (provider === 'http') {
    if (typeof model !== 'string' || !model.trim() || !/^https?:\/\//.test(endpoint ?? '')) {
      throw new Error(name + ' needs a model and a full HTTP(S) chat-completions endpoint.')
    }
    if (jsonMode !== undefined && typeof jsonMode !== 'boolean' && jsonMode !== 'schema') {
      throw new Error(name + ' needs jsonMode set to true, false, or "schema".')
    }
    return
  }
  if (!Object.hasOwn(cliNames, provider)) throw new Error(name + ' uses an unknown provider. Use http, codex, or antigravity.')
  if (typeof model !== 'string' || !model.trim()) throw new Error(name + ' needs a model ID for ' + provider + '.')
  if (executable !== undefined && (typeof executable !== 'string' || !isAbsolute(executable))) {
    throw new Error(name + ' needs an absolute executable path, or omit executable to use PATH.')
  }
}

function runProcess(executable, args, { input, cwd, signal, name }) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const stdout = []
    let length = 0
    let stderr = ''
    let failure
    child.stdout.on('data', chunk => {
      length += chunk.length
      if (length <= maxOutput) stdout.push(chunk)
      else if (!failure) {
        failure = new Error(name + ' produced too much CLI output.')
        child.kill()
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', text => { stderr = (stderr + text).slice(-8192) })
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') failure ??= error
    })
    child.on('error', error => {
      if (error.code === 'ENOENT') {
        failure = new Error(name + ' cannot find ' + executable + '. Make it available on PATH or set the seat’s executable path.')
      } else if (signal.aborted) {
        failure = new Error(name + ' timed out waiting for the model CLI.')
      } else {
        failure ??= new Error(name + ' could not start the model CLI (' + (error.code ?? error.name) + ').')
      }
    })
    child.on('close', code => {
      if (failure) return reject(failure)
      const output = Buffer.concat(stdout).toString('utf8')
      if (code !== 0) {
        const diagnostic = stderr + '\n' + output
        let hint = 'Check its sign-in, model ID, and CLI version.'
        if (/authentication required|not logged in|sign in|log in/i.test(diagnostic)) hint = 'Sign in through the CLI first.'
        else if (/unknown model|unsupported model|model.*not (?:found|available|supported)/i.test(diagnostic)) hint = 'Check the model ID and account access.'
        return reject(new Error(name + ' model CLI exited with code ' + (code ?? 'unknown') + '. ' + hint))
      }
      resolve(output)
    })
    child.stdin.end(input)
  })
}

function antigravityReply(output, name) {
  for (const line of output.trim().split(/\r?\n/).reverse()) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.event !== 'result') continue
    if (event.result?.status === 'SUCCESS' && typeof event.result.response === 'string') return event.result.response
    throw new Error(name + ' did not receive a successful Antigravity result. Check its sign-in and model ID.')
  }
  throw new Error(name + ' did not receive an Antigravity result. Check that agy supports stream-json.')
}

export async function requestCliReply(config, messages, signal, execute = runProcess, schema) {
  const { provider, model, name, executable = defaultExecutable(provider) } = config
  const prompt = [
    messages[0].content,
    'Choose one game action using only the supplied observation. Do not use tools, files, or the network.',
    'Current decision:\n' + messages[1].content,
    ...messages.slice(2).map(message => message.content),
  ].join('\n\n')
  const codex = provider === 'codex'
  const cwd = await mkdtemp(join(tmpdir(), 'stellar-diplomacy-seat-'))
  const schemaFile = codex && schema ? join(cwd, 'decision-schema.json') : null
  const args = codex ? [
    '-a', 'never', 'exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config',
    '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'hooks',
    '-c', 'web_search="disabled"', '-c', 'mcp_servers={}', '-c', 'model_reasoning_effort="low"',
    '--model', model, ...(schemaFile ? ['--output-schema', schemaFile] : []), '-',
  ] : [
    '--sandbox', '--disable-slash-commands',
    '--settings', JSON.stringify({ toolPermission: 'strict', allowNonWorkspaceAccess: false }),
    '--model', model,
    '--input-format', 'stream-json', '--output-format', 'stream-json',
  ]
  const input = codex ? prompt : JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n'
  try {
    if (schemaFile) await writeFile(schemaFile, JSON.stringify(schema), 'utf8')
    const output = await execute(executable, args, { input, cwd, signal, name })
    return codex ? output : antigravityReply(output, name)
  } finally {
    if (schemaFile) await unlink(schemaFile).catch(() => {})
    await rmdir(cwd).catch(() => {})
  }
}

export async function requestHttpReply(config, messages, signal, fetchRequest = fetch, schema) {
  const { model, endpoint, apiKeyEnv, name, jsonMode, timeoutMs } = config
  const key = apiKeyEnv ? process.env[apiKeyEnv] : undefined
  if (apiKeyEnv && !key) throw new Error('Set the ' + apiKeyEnv + ' environment variable for ' + name + '.')
  const headers = { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) }
  const response_format = schema ? { type: 'json_schema', json_schema: { name: 'decision', schema } }
    : jsonMode ? { type: 'json_object' } : undefined
  const body = JSON.stringify({ model, messages, response_format })
  const url = new URL(endpoint)
  if (timeoutMs > 300000 && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    // Local CPU inference can exceed fetch's five-minute response-header deadline.
    const response = await new Promise((resolve, reject) => {
      const request = httpRequest(url, { method: 'POST', headers, signal }, resolve)
      request.once('error', reject)
      request.end(body)
    })
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume()
      throw new Error(name + ' model endpoint returned HTTP ' + response.statusCode + '.')
    }
    const chunks = []
    let length = 0
    for await (const chunk of response) {
      length += chunk.length
      if (length > maxOutput) throw new Error(name + ' produced too much HTTP output.')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')).choices?.[0]?.message?.content
  }
  const response = await fetchRequest(endpoint, { method: 'POST', signal, headers, body })
  if (!response.ok) throw new Error(name + ' model endpoint returned HTTP ' + response.status + '.')
  return (await response.json()).choices?.[0]?.message?.content
}
