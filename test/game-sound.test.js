import test from 'node:test'
import assert from 'node:assert/strict'
import { campaignCue, createGameSound } from '../public/game-sound.js'

test('live campaign sound picks the strongest cue and skips empty resolutions', () => {
  assert.equal(campaignCue([{ type: 'moves', outcomes: [{ order: { action: 'hold' }, result: 'held' }] }]), undefined)
  const clash = { type: 'moves', outcomes: [{ order: { action: 'move' }, result: 'blocked' }] }
  const landing = { type: 'missions', landings: [{}] }
  assert.equal(campaignCue([landing]), 'landing')
  assert.equal(campaignCue([landing, clash]), 'battle')
  assert.equal(campaignCue([clash, { type: 'settlement', captures: [{}] }]), 'capture')
  assert.equal(campaignCue([clash, { type: 'sandworms' }, { type: 'finished', winners: ['F1'] }]), 'victory')
})

test('game sound starts on opt-in and mutes pending tones at the output', async () => {
  const starts = []
  const stops = []
  const levels = []
  const parameter = { setValueAtTime() {}, exponentialRampToValueAtTime() {} }
  class Audio {
    state = 'suspended'
    currentTime = 1
    async resume() { this.state = 'running' }
    createGain() {
      return { gain: { ...parameter, setValueAtTime: value => levels.push(value) }, connect: destination => destination }
    }
    createOscillator() {
      return { frequency: parameter, connect: destination => destination,
        start: at => starts.push(at), stop: at => stops.push(at) }
    }
  }
  const sound = createGameSound(Audio)
  sound.play('victory')
  assert.equal(starts.length, 0)
  assert.equal(await sound.setEnabled(true), true)
  sound.play('victory')
  assert.equal(starts.length, 5)
  assert.ok(stops.every((end, i) => end > starts[i]))
  assert.equal(await sound.setEnabled(false), false)
  assert.equal(levels.at(-1), 0)
  sound.play('battle')
  assert.equal(starts.length, 5)
})
