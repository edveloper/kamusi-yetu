// Suggested words: dictionary entries awaiting review that were found by
// matching words across real sentence pairs (scripts/align-words.py, then
// scripts/import-suggested-words.py). They are CC BY data, not machine
// translation output, but no speaker has checked them yet, so Translate shows
// them only when there is no checked answer, and always labelled.
// Server only (uses the engine's service client).

import { getClient } from '@/lib/translation/engine'
import { eqCondition, escapeLike, ilikeCondition } from '@/lib/postgrest-filter'
import { normalizeText } from '@/lib/translation/matching'
import { words } from '@/lib/translation/evaluation'

type Language = { id: string; code: string }

type Row = {
  id: string
  headword: string
  swahili_translation: string | null
  english_translation: string | null
  validation_status: string
  source_type: string | null
}

export type SuggestedExample = { text: string; swahili: string; source: string | null }

export type SuggestedWord = {
  translation: string
  /** Matched through a Kiswahili word rather than directly. */
  viaSwahili: boolean
  /** The suggested entry behind the answer, whose example sentences are shown. */
  entryId: string
  examples: SuggestedExample[]
}

const COLUMNS = 'id, headword, swahili_translation, english_translation, validation_status, source_type'
const BRIDGES = new Set(['sw', 'en'])
const isSuggestion = (row: Row) => row.validation_status === 'pending' && row.source_type === 'import'
/** Checked entries, and suggestions; not other entries awaiting review. */
const usable = (rows: Row[]) => rows.filter((r) => r.validation_status === 'verified' || isSuggestion(r))

async function byHeadword(languageId: string, text: string): Promise<Row[]> {
  const supabase = getClient()
  if (!supabase) return []
  const { data } = await supabase
    .from('entries')
    .select(COLUMNS)
    .eq('language_id', languageId)
    .in('validation_status', ['verified', 'pending'])
    .or([eqCondition('normalized_headword', normalizeText(text)), ilikeCondition('headword', escapeLike(text.trim()))].join(','))
    .limit(10)
  return usable((data ?? []) as Row[])
}

async function bySwahili(languageId: string, swahili: string[]): Promise<Row[]> {
  const supabase = getClient()
  if (!supabase || swahili.length === 0) return []
  const { data } = await supabase
    .from('entries')
    .select(COLUMNS)
    .eq('language_id', languageId)
    .in('validation_status', ['verified', 'pending'])
    .or(swahili.map((s) => ilikeCondition('swahili_translation', escapeLike(s))).join(','))
    .limit(20)
  return usable((data ?? []) as Row[])
}

/** Kiswahili words for an English word, from checked entries only. */
async function swahiliForEnglish(english: string): Promise<string[]> {
  const supabase = getClient()
  if (!supabase) return []
  const { data } = await supabase
    .from('entries')
    .select('swahili_translation')
    .eq('validation_status', 'verified')
    .ilike('english_translation', escapeLike(english.trim()))
    .not('swahili_translation', 'is', null)
    .limit(20)
  return unique(((data ?? []) as Array<{ swahili_translation: string }>).map((r) => r.swahili_translation))
}

/** English words for a Kiswahili word, from checked entries only. */
async function englishForSwahili(swahili: string[]): Promise<string[]> {
  const supabase = getClient()
  if (!supabase || swahili.length === 0) return []
  const { data } = await supabase
    .from('entries')
    .select('english_translation')
    .eq('validation_status', 'verified')
    .or(swahili.map((s) => ilikeCondition('swahili_translation', escapeLike(s))).join(','))
    .not('english_translation', 'is', null)
    .limit(20)
  return unique(((data ?? []) as Array<{ english_translation: string }>).map((r) => r.english_translation))
}

function unique(values: Array<string | null | undefined>) {
  const seen = new Map<string, string>()
  for (const v of values) {
    const clean = v?.trim()
    if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean)
  }
  return [...seen.values()]
}

/**
 * Suggested answers for a word or two, between the languages that have them.
 * Every answer involves at least one suggested entry: where both sides are
 * checked, the dictionary has already answered.
 */
export async function suggestWords(text: string, from: Language, to: Language, limit = 3): Promise<SuggestedWord[]> {
  if (!text.trim() || words(text).length > 2 || from.code === to.code) return []
  if (BRIDGES.has(from.code) && BRIDGES.has(to.code)) return []

  // What the typed word means in Kiswahili, and whether that came from a suggestion.
  let swahili: string[] = []
  const fromRows: Row[] = []
  if (from.code === 'sw') swahili = [text.trim()]
  else if (from.code === 'en') swahili = await swahiliForEnglish(text)
  else {
    fromRows.push(...(await byHeadword(from.id, text)))
    swahili = unique(fromRows.map((r) => r.swahili_translation))
  }
  if (swahili.length === 0) return []
  const fromSuggested = fromRows.some(isSuggestion)

  const answers: Array<{ translation: string; viaSwahili: boolean; entry: Row }> = []
  if (to.code === 'sw' || to.code === 'en') {
    // The answer is the Kiswahili (or its English); the suggestion is on the typed side.
    const suggested = fromRows.filter(isSuggestion)
    if (suggested.length === 0) return []
    if (to.code === 'sw') {
      for (const row of suggested) if (row.swahili_translation) answers.push({ translation: row.swahili_translation, viaSwahili: false, entry: row })
    } else {
      const english = await englishForSwahili(unique(suggested.map((r) => r.swahili_translation)))
      for (const word of english) answers.push({ translation: word, viaSwahili: true, entry: suggested[0] })
    }
  } else {
    const rows = await bySwahili(to.id, swahili)
    for (const row of rows) {
      if (!isSuggestion(row) && !fromSuggested) continue
      answers.push({ translation: row.headword, viaSwahili: from.code !== 'sw', entry: isSuggestion(row) ? row : fromRows.find(isSuggestion) ?? row })
    }
  }

  const seen = new Set<string>()
  const picked = answers.filter((a) => {
    const key = a.translation.trim().toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, limit)
  if (picked.length === 0) return []

  const supabase = getClient()
  const ids = [...new Set(picked.map((a) => a.entry.id))]
  const { data } = supabase
    ? await supabase.from('entry_usage_examples').select('entry_id, example_text, swahili_translation, source_name').in('entry_id', ids).limit(40)
    : { data: [] }
  const examples = new Map<string, SuggestedExample[]>()
  for (const e of (data ?? []) as Array<{ entry_id: string; example_text: string; swahili_translation: string | null; source_name: string | null }>) {
    if (!e.swahili_translation) continue
    const list = examples.get(e.entry_id) ?? []
    if (list.length < 2) list.push({ text: e.example_text, swahili: e.swahili_translation, source: e.source_name })
    examples.set(e.entry_id, list)
  }

  return picked.map((a) => ({
    translation: a.translation,
    viaSwahili: a.viaSwahili,
    entryId: a.entry.id,
    examples: examples.get(a.entry.id) ?? [],
  }))
}
