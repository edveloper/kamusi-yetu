// Suggested words: dictionary entries (and extra English senses) awaiting
// review that were found by matching words across real sentence pairs
// (scripts/align-words.py, scripts/import-suggested-words.py,
// scripts/import-english-suggestions.py). They are CC BY data, not machine
// translation output, but no speaker has checked them yet, so Translate shows
// them only when there is no checked answer, and always labelled.
// Server only (uses the engine's service client).

import { getClient } from '@/lib/translation/engine'
import { eqCondition, escapeLike, ilikeCondition } from '@/lib/postgrest-filter'
import { normalizeText, splitTerms } from '@/lib/translation/matching'
import { words } from '@/lib/translation/evaluation'

type Language = { id: string; code: string }

type Row = {
  id: string
  language_id: string
  headword: string
  swahili_translation: string | null
  english_translation: string | null
  validation_status: string
  source_type: string | null
  /** English from a suggested extra sense (entry_senses, pending). */
  suggestedEnglish?: string[]
}

export type SuggestedExample = { text: string; translation: string; source: string | null }

export type SuggestedWord = {
  translation: string
  /** Matched through a Kiswahili or English word rather than directly. */
  via: 'swahili' | 'english' | null
  /** The suggested entry behind the answer, whose example sentences are shown. */
  entryId: string
  examples: SuggestedExample[]
}

const COLUMNS = 'id, language_id, headword, swahili_translation, english_translation, validation_status, source_type'
const BRIDGES = new Set(['sw', 'en'])
const isSuggestion = (row: Row) =>
  (row.validation_status === 'pending' && row.source_type === 'import') || (row.suggestedEnglish?.length ?? 0) > 0
/** Checked entries, and suggestions; not other entries awaiting review. */
const usable = (rows: Row[]) =>
  rows.filter((r) => r.validation_status === 'verified' || (r.validation_status === 'pending' && r.source_type === 'import'))

function unique(values: Array<string | null | undefined>) {
  const seen = new Map<string, string>()
  for (const v of values) {
    const clean = v?.trim()
    if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean)
  }
  return [...seen.values()]
}

/** "cattle; livestock" is two terms; "Food in Dholuo" is "food". */
function terms(value: string | null | undefined) {
  if (!value) return []
  return splitTerms(value)
    .map((t) => t.replace(/\s+in\s+(dholuo|kikuyu|kalenjin|taita|kiswahili|english)$/i, '').replace(/^(to|a|an|the)\s+/i, '').trim())
    .filter((t) => t.length > 0 && t.length <= 40)
}

const anyOf = (column: string, values: string[]) => values.map((v) => ilikeCondition(column, escapeLike(v))).join(',')

async function select(build: (q: ReturnType<NonNullable<ReturnType<typeof getClient>>['from']>) => PromiseLike<{ data: unknown }>) {
  const supabase = getClient()
  if (!supabase) return []
  const { data } = await build(supabase.from('entries'))
  return usable((data ?? []) as Row[])
}

/** Pending English senses, attached to the entries they belong to. */
async function withSuggestedEnglish(rows: Row[]) {
  const supabase = getClient()
  if (!supabase || rows.length === 0) return rows
  const { data } = await supabase
    .from('entry_senses')
    .select('entry_id, english_translation')
    .eq('validation_status', 'pending')
    .in('entry_id', rows.map((r) => r.id))
  const extra = new Map<string, string[]>()
  for (const s of (data ?? []) as Array<{ entry_id: string; english_translation: string | null }>) {
    if (s.english_translation) extra.set(s.entry_id, [...(extra.get(s.entry_id) ?? []), s.english_translation])
  }
  return rows.map((r) => ({ ...r, suggestedEnglish: extra.get(r.id) }))
}

async function byHeadword(languageId: string, text: string) {
  const rows = await select((q) =>
    q.select(COLUMNS).eq('language_id', languageId).in('validation_status', ['verified', 'pending'])
      .or([eqCondition('normalized_headword', normalizeText(text)), ilikeCondition('headword', escapeLike(text.trim()))].join(','))
      .limit(10)
  )
  return withSuggestedEnglish(rows)
}

async function byMeaning(languageId: string, swahili: string[], english: string[]) {
  const conditions = [anyOf('swahili_translation', swahili), anyOf('english_translation', english)].filter(Boolean).join(',')
  if (!conditions) return []
  const rows = await select((q) =>
    q.select(COLUMNS).eq('language_id', languageId).in('validation_status', ['verified', 'pending']).or(conditions).limit(30)
  )
  // Entries whose only English is a suggested extra sense.
  const supabase = getClient()
  if (supabase && english.length > 0) {
    const { data } = await supabase
      .from('entry_senses')
      .select(`english_translation, entries!inner(${COLUMNS})`)
      .eq('validation_status', 'pending')
      .eq('entries.language_id', languageId)
      .or(anyOf('english_translation', english))
      .limit(10)
    for (const s of (data ?? []) as unknown as Array<{ english_translation: string; entries: Row }>) {
      if (s.entries.validation_status === 'verified' && !rows.some((r) => r.id === s.entries.id)) {
        rows.push({ ...s.entries, suggestedEnglish: [s.english_translation] })
      }
    }
  }
  return rows
}

/** The other bridge language's words for these, from checked entries only. */
async function bridge(column: 'swahili_translation' | 'english_translation', other: 'english_translation' | 'swahili_translation', values: string[]) {
  const supabase = getClient()
  if (!supabase || values.length === 0) return []
  const { data } = await supabase
    .from('entries')
    .select(other)
    .eq('validation_status', 'verified')
    .or(anyOf(column, values))
    .not(other, 'is', null)
    .limit(20)
  return unique(((data ?? []) as Array<Record<string, string>>).flatMap((r) => terms(r[other])))
}

const englishOf = (r: Row) => [...terms(r.english_translation), ...(r.suggestedEnglish ?? [])]

/**
 * Suggested answers for a word or two, between the languages that have them.
 * Every answer involves at least one suggestion: where both sides are
 * checked, the dictionary has already answered.
 */
export async function suggestWords(text: string, from: Language, to: Language, limit = 3): Promise<SuggestedWord[]> {
  if (!text.trim() || words(text).length > 2 || from.code === to.code) return []
  if (BRIDGES.has(from.code) && BRIDGES.has(to.code)) return []

  // What the typed word means in Kiswahili and English.
  const fromRows: Row[] = BRIDGES.has(from.code) ? [] : await byHeadword(from.id, text)
  let swahili: string[] = []
  let english: string[] = []
  if (from.code === 'sw') swahili = [text.trim()]
  else if (from.code === 'en') english = [text.trim()]
  else {
    swahili = unique(fromRows.flatMap((r) => terms(r.swahili_translation)))
    english = unique(fromRows.flatMap(englishOf))
  }
  if (swahili.length === 0 && english.length === 0) return []
  const fromSuggested = fromRows.find(isSuggestion) ?? null

  const answers: Array<{ translation: string; via: SuggestedWord['via']; entry: Row }> = []
  if (to.code === 'sw' || to.code === 'en') {
    // The answer is a meaning of the typed word; the suggestion is on the typed side.
    const suggested = fromRows.filter(isSuggestion)
    for (const row of suggested) {
      const direct = to.code === 'sw' ? terms(row.swahili_translation) : englishOf(row)
      for (const word of direct) answers.push({ translation: word, via: null, entry: row })
    }
    if (answers.length === 0 && fromRows.length > 0) {
      // Cross to the other bridge language through any language's entry with
      // the same meaning: Dholuo jopur is wakulima, Kikuyu arĩmi is wakulima
      // and farmers, so jopur is farmers. A suggestion on either side makes it one.
      const [column, other] = to.code === 'en'
        ? (['swahili_translation', 'english_translation'] as const)
        : (['english_translation', 'swahili_translation'] as const)
      const values = to.code === 'en' ? swahili : english
      const supabase = getClient()
      if (supabase && values.length > 0) {
        const { data } = await supabase
          .from('entries')
          .select(COLUMNS)
          .in('validation_status', ['verified', 'pending'])
          .or(anyOf(column, values))
          .not(other, 'is', null)
          .limit(30)
        for (const row of usable((data ?? []) as Row[])) {
          const viaRowSuggested = row.validation_status === 'pending'
          if (!viaRowSuggested && !fromSuggested) continue
          const entry = viaRowSuggested ? row : (fromSuggested as Row)
          for (const word of terms(row[other])) answers.push({ translation: word, via: to.code === 'en' ? 'swahili' : 'english', entry })
        }
      }
    }
  } else {
    // Between two languages, or from Kiswahili or English: match on meaning.
    if (from.code === 'en' && swahili.length === 0) swahili = await bridge('english_translation', 'swahili_translation', english)
    const rows = await byMeaning(to.id, swahili, english)
    for (const row of rows) {
      if (!isSuggestion(row) && !fromSuggested) continue
      const viaSwahili = swahili.some((s) => terms(row.swahili_translation).some((t) => t.toLowerCase() === s.toLowerCase()))
      const via: SuggestedWord['via'] =
        from.code === 'sw' ? (viaSwahili ? null : 'english') : from.code === 'en' ? (viaSwahili ? 'swahili' : null) : viaSwahili ? 'swahili' : 'english'
      answers.push({ translation: row.headword, via, entry: isSuggestion(row) ? row : fromSuggested ?? row })
    }
  }

  const seen = new Set<string>()
  const picked = answers
    .sort((a, b) => Number(a.via !== null) - Number(b.via !== null))
    .filter((a) => {
      const key = a.translation.trim().toLowerCase()
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, limit)
  if (picked.length === 0) return []

  const supabase = getClient()
  const ids = [...new Set(picked.map((a) => a.entry.id))]
  const { data } = supabase
    ? await supabase
        .from('entry_usage_examples')
        .select('entry_id, example_text, swahili_translation, english_translation, source_name')
        .in('entry_id', ids)
        .limit(40)
    : { data: [] }
  const examples = new Map<string, SuggestedExample[]>()
  for (const e of (data ?? []) as Array<{ entry_id: string; example_text: string; swahili_translation: string | null; english_translation: string | null; source_name: string | null }>) {
    const translation = e.swahili_translation ?? e.english_translation
    if (!translation) continue
    const list = examples.get(e.entry_id) ?? []
    if (list.length < 2) list.push({ text: e.example_text, translation, source: e.source_name })
    examples.set(e.entry_id, list)
  }

  return picked.map((a) => ({
    translation: a.translation,
    via: a.via,
    entryId: a.entry.id,
    examples: examples.get(a.entry.id) ?? [],
  }))
}
