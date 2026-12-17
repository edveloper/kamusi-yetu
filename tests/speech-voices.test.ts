import test from 'node:test'
import assert from 'node:assert/strict'
import { canSpeak } from '../lib/speech/voices.ts'

test('reads plain sentences in languages with an accepted voice', () => {
  assert.ok(canSpeak('Pika chakula hadi kiive vizuri sana.', 'sw'))
  assert.ok(canSpeak("Be itiyo gi yedhe ma geng'o tuoche?", 'luo'))
})

test('refuses languages without a voice, empty text and digits', () => {
  assert.equal(canSpeak('Supa', 'mas'), false)
  assert.equal(canSpeak('Hello', 'en'), false)
  assert.equal(canSpeak('  ', 'sw'), false)
  assert.equal(canSpeak('Nina watoto 3.', 'sw'), false)
})

test('refuses Somali letters its voice would skip', () => {
  assert.equal(canSpeak('Spinachi waa cunto.', 'som'), false)
  assert.ok(canSpeak('Dalaggu waa badan.', 'som'))
})
