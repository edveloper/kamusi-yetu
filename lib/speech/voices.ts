// Which languages can be read aloud, and by which voice. Chosen from the
// listening test of 17 December 2026, where speakers judged the voices.
// Both models are CC BY-NC 4.0: clips are free, unsold, labelled, and never
// saved into the dictionary. The voices run in services/voice-space/.

// Turn on once the voice Space is running and sql/127 has been applied.
export const SPEECH_LIVE: boolean = false

// Also the key for saved clips, so changing a name starts fresh ones.
const MMS = 'mms@1'
const OMNI = 'omnivoice@1'
const VOICES: Record<string, string> = {
  sw: MMS,
  som: MMS,
  ki: MMS,
  luo: OMNI,
  kal: OMNI,
  dav: OMNI,
  kam: OMNI,
}

export function voiceFor(code: string): string | null {
  return VOICES[code] ?? null
}

/**
 * Whether this text can be read aloud faithfully. Not if it has digits: Meta's
 * voices skip some of them silently, and nobody has checked how OmniVoice says
 * numbers in these languages. The Somali voice has no p, v or z.
 */
export function canSpeak(text: string, code: string) {
  if (!voiceFor(code) || !text.trim() || text.length > 400 || /\p{N}/u.test(text)) return false
  return !(code === 'som' && /[pvz]/i.test(text))
}
