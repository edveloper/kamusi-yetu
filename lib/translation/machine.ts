// Machine translation through LughaKonnect's private Hugging Face Space
// (services/translate-space/), NLLB-200 by Meta under CC BY-NC 4.0.
// Shown free and labelled; never saved into the dictionary (sql/124).

// NLLB-200 distilled 1.3B adapted by LughaKonnect (services/finetune/), run 3
// on the Space's MODEL_REVISION. Also the key for saved answers, so changing it
// starts a fresh cache.
export const MACHINE_MODEL = 'Edveloper/lughakonnect-nllb@run3'
// Bukusu (bxk) is in the model but not offered: nearly all it learned from was
// Bible text, since removed from the data (2026-11-21). It returns when there
// are real Bukusu sentence pairs to train on.
export const MACHINE_LANGUAGES = new Set(['sw', 'en', 'luo', 'ki', 'kam', 'som', 'dav', 'kal', 'rag', 'lri', 'mas'])
// Still learning from a small set, labelled Early: Kidaw'ida, Kalenjin, Logooli
// and Marachi (run 2, Kiswahili pairs only), Kamba (run 3, about 6,000 English
// pairs) and Maasai (run 3, new to the model).
export const EARLY_MACHINE_LANGUAGES = new Set(['dav', 'kal', 'rag', 'lri', 'kam', 'mas'])
export const MACHINE_MAX_CHARS = 400

export function machinePairIsEarly(from: string, to: string) {
  return EARLY_MACHINE_LANGUAGES.has(from) || EARLY_MACHINE_LANGUAGES.has(to)
}

/**
 * How far machine translation has come in each language, for the public pages.
 *   trained  trained on LughaKonnect's sentence pairs and tested on sentences it never saw
 *   early    new to the model, learning from a smaller set; labelled Early on Translate
 *   base     Meta's model as it comes, not yet trained on our data
 *   bridge   Kiswahili: the model already handles it well, and the others
 *            translate through it
 * A language not listed has no machine translation yet.
 */
export type MachineLevel = 'trained' | 'early' | 'base' | 'bridge'

export function machineLevel(code: string): MachineLevel | null {
  if (!MACHINE_LANGUAGES.has(code) || code === 'en') return null
  if (code === 'sw') return 'bridge'
  if (EARLY_MACHINE_LANGUAGES.has(code)) return 'early'
  return 'trained'
}

/**
 * The held-out test: chrF, 0 to 100, against a speaker's own translation, on
 * sentences the model never saw in training (the last cell of the training
 * notebook, services/finetune). Kiswahili both ways, and English both ways where
 * the language has English pairs. null means not measured.
 *
 * Run 3, 4 December 2026, up to 120 sentences per language and bridge. Run 2
 * (21 November) for comparison, into and from Kiswahili: ki 66.1 / 63.6,
 * luo 53.3 / 52.4, dav 48.1 / 46.5, kal 31.9 / 29.2.
 */
export type MachineScore = {
  toSwahili: number | null
  fromSwahili: number | null
  toEnglish?: number | null
  fromEnglish?: number | null
  sentences: number
}
export const MACHINE_TEST = {
  date: '4 December 2026',
  scores: {
    som: { toSwahili: 77.1, fromSwahili: 70.2, toEnglish: 75.2, fromEnglish: 68.6, sentences: 120 },
    ki: { toSwahili: 66.3, fromSwahili: 63.1, toEnglish: 49.9, fromEnglish: 53.8, sentences: 120 },
    luo: { toSwahili: 54.0, fromSwahili: 51.8, toEnglish: 50.4, fromEnglish: 54.4, sentences: 120 },
    dav: { toSwahili: 46.1, fromSwahili: 46.0, sentences: 120 },
    mas: { toSwahili: 45.3, fromSwahili: 40.3, toEnglish: 38.3, fromEnglish: 35.0, sentences: 120 },
    kam: { toSwahili: null, fromSwahili: null, toEnglish: 36.2, fromEnglish: 55.3, sentences: 120 },
    kal: { toSwahili: 33.0, fromSwahili: 31.8, sentences: 120 },
    rag: { toSwahili: 35.7, fromSwahili: 24.7, sentences: 120 },
    lri: { toSwahili: 48.0, fromSwahili: 39.1, sentences: 116 },
  } as Record<string, MachineScore>,
}

const SPACE_URL = 'https://edveloper-lughakonnect-translate.hf.space/gradio_api/call/translate'

export function machinePairSupported(from: string, to: string) {
  return from !== to && MACHINE_LANGUAGES.has(from) && MACHINE_LANGUAGES.has(to)
}

/** Whitespace collapsed, so "a  b" and "a b" are one request. */
export function cleanMachineInput(text: string) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Ask the Space. A Space that has been asleep takes a minute or two to wake,
 * so the wait is long; the page shows a note while it runs.
 */
export async function callTranslateSpace(text: string, from: string, to: string, timeoutMs = 120_000) {
  const token = process.env.HF_TOKEN
  if (!token) throw new Error('Machine translation is not configured.')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const signal = AbortSignal.timeout(timeoutMs)

  const start = await fetch(SPACE_URL, { method: 'POST', headers, body: JSON.stringify({ data: [text, from, to] }), signal })
  if (!start.ok) throw new Error(`Space returned ${start.status}`)
  const { event_id } = (await start.json()) as { event_id?: string }
  if (!event_id) throw new Error('Space did not accept the request')

  const stream = await fetch(`${SPACE_URL}/${event_id}`, { headers, signal })
  const lines = (await stream.text()).trim().split('\n')
  const kind = lines.find((l) => l.startsWith('event:'))?.slice(6).trim()
  const data = lines.filter((l) => l.startsWith('data:')).pop()?.slice(5).trim()
  if (kind !== 'complete' || !data) {
    // An "error" event carries the reason, e.g. "ZeroGPU quota exceeded".
    throw new Error(`Space ${kind ?? 'gave no answer'}: ${String(data ?? '').slice(0, 300)}`)
  }
  const [translation] = JSON.parse(data) as [string]
  return String(translation ?? '').trim()
}
