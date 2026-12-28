import type { Metadata } from 'next'
import Link from 'next/link'
import { SITE_URL } from '@/lib/constants/site'
import { getTranslatableLanguages, getEntryRecordings, getEntrySummary } from '@/lib/public-site'
import { runTranslation } from '@/lib/translation/engine'
import { words } from '@/lib/translation/evaluation'
import { similarSentences, wordByWord, type SimilarPair, type WordHelp } from '@/lib/translation/sentence-help'
import { MACHINE_MAX_CHARS, machinePairSupported } from '@/lib/translation/machine'
import { suggestWords, type SuggestedWord } from '@/lib/translation/suggested'
import MachineTranslation from '@/components/translate/MachineTranslation'
import type { TranslationPath } from '@/lib/translation/pipeline'
import TranslateControls from '@/components/translate/TranslateControls'
import Waveform from '@/components/ui/Waveform'
import AnswerActions from '@/components/translate/AnswerActions'

// A translation is now a location, not a transient client state. /translate?
// from=luo&to=en&q=Aheri can be linked, sent to someone and read by a crawler,
// which also makes every successful lookup a page that can be found.

export const revalidate = 300

type SearchParams = Promise<Record<string, string | string[] | undefined>>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''

const PATH_LABEL: Record<TranslationPath, string> = {
  concept: 'Same recorded meaning',
  direct_edge: 'Direct pair',
  direct_bridge: 'Through its own translation',
  pivot_sw: 'Via Kiswahili',
  pivot_en: 'Via English',
  pivot_sw_en: 'Via Kiswahili then English',
  pivot_en_sw: 'Via English then Kiswahili',
}

const SUGGESTED_NOTE =
  'Found by matching words across thousands of real translated sentences. No speaker has checked it yet, so treat it as a good guess.'

const PATH_NOTE: Record<TranslationPath, string> = {
  concept: 'Both languages record a word for the same meaning. The strongest kind of match.',
  direct_edge: 'Someone has explicitly linked these two entries.',
  direct_bridge: "Taken from the entry's own English or Kiswahili translation.",
  pivot_sw: 'Matched through a shared Kiswahili translation, so treat it as a good guess.',
  pivot_en: 'Matched through a shared English translation, so treat it as a good guess.',
  pivot_sw_en: 'Routed through two languages. Worth checking with a speaker.',
  pivot_en_sw: 'Routed through two languages. Worth checking with a speaker.',
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams
}): Promise<Metadata> {
  const params = await searchParams
  const q = one(params.q)
  const from = one(params.from)
  const to = one(params.to)

  if (!q) {
    return {
      title: 'Translate',
      description: 'Move a word or phrase between any two Kenyan languages.',
      alternates: { canonical: `${SITE_URL}/translate` },
    }
  }

  const languages = await getTranslatableLanguages()
  const fromName = languages.find((l) => l.code === from)?.name ?? from
  const toName = languages.find((l) => l.code === to)?.name ?? to

  return {
    title: `${q} in ${toName}`,
    description: `How to say ${q} from ${fromName} in ${toName}.`,
    alternates: { canonical: `${SITE_URL}/translate?from=${from}&to=${to}&q=${encodeURIComponent(q)}` },
  }
}

export default async function TranslatePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const languages = await getTranslatableLanguages()

  const fallbackFrom = languages.find((l) => l.code === 'sw')?.code ?? languages[0]?.code ?? ''
  const fallbackTo = languages.find((l) => l.code === 'en')?.code ?? languages[1]?.code ?? ''

  const from = one(params.from) || fallbackFrom
  const to = one(params.to) || fallbackTo
  const q = one(params.q)

  const fromLang = languages.find((l) => l.code === from) ?? null
  const toLang = languages.find((l) => l.code === to) ?? null

  const wordCount = words(q).length

  let outcome: Awaited<ReturnType<typeof runTranslation>> | null = null
  if (q && fromLang && toLang) {
    outcome = await runTranslation(
      {
        text: q,
        sourceLanguageId: fromLang.id,
        targetLanguageId: toLang.id,
        limit: 8,
      },
      // A short phrase nobody has recorded is a real gap. A whole sentence is
      // not: its missing words are logged one by one below instead.
      { recordGaps: wordCount <= 3 }
    )
  }

  const results = outcome?.ok ? outcome.result : []

  // No checked answer for a word or two: words found in real sentence pairs
  // that no speaker has checked yet (lib/translation/suggested.ts), labelled.
  const suggestions: SuggestedWord[] =
    q && fromLang && toLang && outcome?.ok === true && results.length === 0 && wordCount <= 2
      ? await suggestWords(q, fromLang, toLang)
      : []

  // A sentence with no recorded translation as a whole: show each word, and
  // real sentence pairs that are close (lib/translation/sentence-help.ts).
  const sentence = wordCount >= 2 && results.length === 0 && suggestions.length === 0 && outcome?.ok === true
  // No checked answer: a labelled machine translation, where NLLB covers both
  // languages (lib/translation/machine.ts). It loads in the browser afterwards.
  const machine =
    Boolean(process.env.HF_TOKEN) &&
    results.length === 0 && suggestions.length === 0 && outcome?.ok === true && q.length <= MACHINE_MAX_CHARS && machinePairSupported(from, to)
  const machineBox =
    machine && fromLang && toLang ? (
      <MachineTranslation key={`${from}|${to}|${q}`} q={q} from={from} to={to} fromName={fromLang.name} toName={toLang.name} />
    ) : null
  let breakdown: Array<WordHelp & { suggested?: boolean }> = []
  let similar: SimilarPair[] = []
  if (sentence && fromLang && toLang) {
    ;[breakdown, similar] = await Promise.all([
      wordByWord(q, fromLang.id, toLang.id),
      similarSentences(q, fromLang, toLang),
    ])
    // A word with no checked answer may still have a suggested one.
    const fl = fromLang, tl = toLang
    breakdown = await Promise.all(
      breakdown.map(async (item) => {
        if (item.translation) return item
        const [hint] = await suggestWords(item.word, fl, tl, 1)
        return hint ? { ...item, translation: hint.translation, suggested: true } : item
      })
    )
  }
  const best = results[0] ?? null
  const alternates = results.slice(1)

  // If the answer has a recording, you should be able to hear it. This is the
  // whole point of collecting audio and it costs one query.
  // A bare word is not an answer. Pull the entry behind it so the result can
  // carry its definition and be opened.
  const [recordings, summary] = await Promise.all([
    best?.target_entry_id ? getEntryRecordings(best.target_entry_id) : Promise.resolve([]),
    best?.target_entry_id ? getEntrySummary(best.target_entry_id) : Promise.resolve(null),
  ])

  return (
    <div className="min-h-screen bg-paper">
      {/* ---------------------------------------------------------- controls */}
      <header className="border-b border-ink-900 bg-ink-900 text-paper">
        <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 md:py-14">
          <p className="mark label mb-5 text-signal-300">Translate</p>
          {!q && (
            <h1 className="display mb-8 max-w-2xl text-4xl sm:text-5xl">
              Between any two Kenyan languages, not just to English
            </h1>
          )}
          <TranslateControls languages={languages} from={from} to={to} q={q} />
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        {q && (
          <h1 className="sr-only">
            {toLang?.name ?? to} translation of &ldquo;{q}&rdquo;
          </h1>
        )}
        {/* ------------------------------------------------------ the answer */}
        {q && best && (
          <section aria-label="Translation">
            <p className="label mb-3 text-ink-500">
              {fromLang?.name} to {toLang?.name}
            </p>
            {best.target_entry_id ? (
              <Link
                href={`/entry/${best.target_entry_id}`}
                className="vt-answer land headword group block break-words text-5xl text-ink-900 transition-colors hover:text-signal-600 sm:text-6xl md:text-7xl"
              >
                {best.translation}
              </Link>
            ) : (
              <p className="vt-answer land headword break-words text-5xl text-ink-900 sm:text-6xl md:text-7xl">
                {best.translation}
              </p>
            )}

            {summary && (
              <div className="land land-late mt-4 max-w-2xl">
                <p className="label mb-2 text-ink-500">
                  {summary.language?.name}
                  {summary.language?.native_name && summary.language.native_name !== summary.language.name
                    ? ` · ${summary.language.native_name}`
                    : ''}
                  {summary.partOfSpeech ? ` · ${summary.partOfSpeech}` : ''}
                </p>
                {summary.definition && (
                  <p className="definition text-ink-800">{summary.definition}</p>
                )}
                {(summary.english || summary.swahili) && (
                  <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-2">
                    {summary.english && (
                      <div>
                        <dt className="label text-ink-500">English</dt>
                        <dd className="text-ink-800">{summary.english}</dd>
                      </div>
                    )}
                    {summary.swahili && (
                      <div>
                        <dt className="label text-ink-500">Kiswahili</dt>
                        <dd className="text-ink-800">{summary.swahili}</dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            )}

            <div className="land land-late mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="border border-ink-900 bg-ink-900 px-2.5 py-1 text-xs font-semibold text-paper">
                {PATH_LABEL[best.path_type]}
              </span>
              {(best.via_paths ?? []).slice(1).map((path) => (
                <span
                  key={path}
                  className="border border-ink-300 px-2.5 py-1 text-xs font-semibold text-ink-600"
                >
                  Also {PATH_LABEL[path].charAt(0).toLowerCase() + PATH_LABEL[path].slice(1)}
                </span>
              ))}
              {best.match_kind === 'phrase' && (
                <span className="label text-ink-500">Phrase</span>
              )}
            </div>

            <p className="land land-late mt-3 max-w-xl text-[0.9375rem] text-ink-600">
              {PATH_NOTE[best.path_type]}
            </p>

            <div className="land land-late mt-5">
              <AnswerActions text={best.translation} />
            </div>

            {recordings.length > 0 && (
              <div className="mt-8 border-t border-ink-200 pt-6">
                <h2 className="mark label mb-3 text-ink-600">Hear it</h2>
                <Waveform
                  src={recordings[0].url}
                  caption={
                    recordings[0].speakerType === 'native'
                      ? 'First-language speaker'
                      : recordings[0].speakerType ?? undefined
                  }
                />
              </div>
            )}

          </section>
        )}

        {/* -------------------------------------------------------- alternates */}
        {alternates.length > 0 && (
          <section className="mt-12 border-t border-ink-200 pt-8">
            <h2 className="mark label mb-4 text-ink-600">Other candidates</h2>
            <ul className="stagger border-t border-ink-200">
              {alternates.map((candidate, index) => (
                <li
                  key={`${candidate.translation}-${index}`}
                  style={{ '--i': index } as React.CSSProperties}
                  className="border-b border-ink-200"
                >
                  {candidate.target_entry_id ? (
                    <Link
                      href={`/entry/${candidate.target_entry_id}`}
                      className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5 transition-colors hover:bg-paper-warm"
                    >
                      <span className="text-xl font-semibold text-ink-900">
                        {candidate.translation}
                      </span>
                      <span className="label text-ink-500">
                        {PATH_LABEL[candidate.path_type]}
                      </span>
                    </Link>
                  ) : (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5">
                      <span className="text-xl font-semibold text-ink-900">
                        {candidate.translation}
                      </span>
                      <span className="label text-ink-500">
                        {PATH_LABEL[candidate.path_type]}
                      </span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-4 max-w-xl text-sm text-ink-600">
              More than one word can be right. If you speak {toLang?.name} and one of these is
              wrong, say so on its entry page.
            </p>
          </section>
        )}

        {/* --------------------------------------------------------- sentence */}
        {sentence && (
          <section aria-label="Sentence help">
            {/* The machine translation is the answer, so it comes first. Without
              * one, saying plainly that there is no answer is the answer. */}
            {machineBox ? (
              <>
                {machineBox}
                <p className="mt-6 max-w-xl text-[0.9375rem] text-ink-600">
                  No speaker has checked a {toLang?.name} translation of this whole sentence yet.
                  Below is each word on its own
                  {similar.length > 0 ? ', and real sentences that say something similar.' : '.'}
                </p>
              </>
            ) : (
              <>
                <p className="label mb-3 text-signal-500">Not recorded as a whole yet</p>
                <p className="display max-w-2xl text-3xl text-ink-900 sm:text-4xl">
                  No checked {toLang?.name} translation for this sentence yet
                </p>
                <p className="mt-5 max-w-xl text-ink-700">
                  This dictionary translates words and set phrases that speakers have checked.
                  Here is each word on its own
                  {similar.length > 0 ? ', and real sentences that say something similar.' : '.'}
                </p>
              </>
            )}

            {breakdown.length > 0 && (
              <div className="mt-10">
                <h2 className="mark label mb-4 text-ink-600">Word by word</h2>
                <ul className="border-t border-ink-200">
                  {breakdown.map((item, index) => (
                    <li
                      key={`${item.word}-${index}`}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-baseline gap-x-6 border-b border-ink-200 py-3"
                    >
                      <span className="break-words text-lg text-ink-700">{item.word}</span>
                      {item.translation ? (
                        item.entryId ? (
                          <Link
                            href={`/entry/${item.entryId}`}
                            className="break-words text-lg font-semibold text-ink-900 hover:text-signal-600"
                          >
                            {item.translation}
                          </Link>
                        ) : (
                          <span className="break-words text-lg font-semibold text-ink-900">
                            {item.translation}
                            {item.suggested && <span className="label ml-2 align-middle text-signal-600">Suggested</span>}
                          </span>
                        )
                      ) : (
                        <span className="text-sm text-ink-500">
                          Not recorded yet ·{' '}
                          <Link
                            href={`/contribute/gaps?lang=${encodeURIComponent(to)}`}
                            className="font-semibold text-signal-600 underline underline-offset-2"
                          >
                            Add it
                          </Link>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {wordCount > breakdown.length && (
                  <p className="mt-3 text-sm text-ink-500">The first {breakdown.length} words only.</p>
                )}
                <p className="mt-4 max-w-xl text-sm text-ink-600">
                  This is not a translation. Word order and grammar change between languages, so
                  read it as a guide to the parts.
                </p>
              </div>
            )}

            {similar.length > 0 && (
              <div className="mt-12">
                <h2 className="mark label mb-4 text-ink-600">Real sentences like it</h2>
                <ul className="space-y-6 border-t border-ink-200 pt-6">
                  {similar.map((pair) => (
                    <li key={pair.id} className="border-l-2 border-ink-900 pl-4">
                      <p className="label mb-1 text-ink-500">{fromLang?.name}</p>
                      <p className="text-ink-800">{pair.from}</p>
                      <p className="label mb-1 mt-3 text-ink-500">{toLang?.name}</p>
                      <p className="text-lg font-semibold text-ink-900">{pair.to}</p>
                      <p className="mt-2 font-mono text-[11px] text-ink-500">
                        {pair.sourceUrl ? (
                          <a href={pair.sourceUrl} className="underline underline-offset-2 hover:text-ink-800" rel="noopener">
                            {pair.source}
                          </a>
                        ) : (
                          pair.source
                        )}
                        {pair.sourceOrigin ? `, ${pair.sourceOrigin}` : ''} · {pair.licence}
                      </p>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 max-w-xl text-sm text-ink-600">
                  Chosen because they share words with yours. They may not mean the same thing.
                </p>
              </div>
            )}
          </section>
        )}

        {/* -------------------------------------------------------- suggested */}
        {q && suggestions.length > 0 && (
          <section aria-label="Suggested translation">
            <p className="label mb-3 text-ink-500">
              {fromLang?.name} to {toLang?.name}
            </p>
            <p className="vt-answer land headword break-words text-5xl text-ink-900 sm:text-6xl md:text-7xl">
              {suggestions[0].translation}
            </p>
            <div className="land land-late mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="border border-signal-500 px-2.5 py-1 text-xs font-semibold text-signal-600">
                Suggested Word
              </span>
              {suggestions[0].via && (
                <span className="border border-ink-300 px-2.5 py-1 text-xs font-semibold text-ink-600">
                  {suggestions[0].via === 'swahili' ? 'Via Kiswahili' : 'Via English'}
                </span>
              )}
            </div>
            <p className="land land-late mt-3 max-w-xl text-[0.9375rem] text-ink-600">{SUGGESTED_NOTE}</p>

            {suggestions[0].examples.length > 0 && (
              <div className="mt-8">
                <h2 className="mark label mb-4 text-ink-600">Where it was found</h2>
                <ul className="space-y-5 border-t border-ink-200 pt-5">
                  {suggestions[0].examples.map((example) => (
                    <li key={example.text} className="border-l-2 border-ink-900 pl-4">
                      <p className="text-ink-900">{example.text}</p>
                      <p className="mt-1 text-ink-600">{example.translation}</p>
                      {example.source && <p className="mt-1 font-mono text-[11px] text-ink-500">{example.source} · CC BY 4.0</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {suggestions.length > 1 && (
              <div className="mt-10">
                <h2 className="mark label mb-4 text-ink-600">Other suggestions</h2>
                <ul className="border-t border-ink-200">
                  {suggestions.slice(1).map((s) => (
                    <li key={s.translation} className="flex flex-wrap items-baseline justify-between gap-x-6 border-b border-ink-200 py-3.5">
                      <span className="text-xl font-semibold text-ink-900">{s.translation}</span>
                      <span className="label text-ink-500">{s.via === 'swahili' ? 'Suggested, via Kiswahili' : s.via === 'english' ? 'Suggested, via English' : 'Suggested'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="mt-8 max-w-xl text-sm text-ink-600">
              If you speak {toLang?.name} and know the right word,{' '}
              <Link href={`/contribute/gaps?lang=${encodeURIComponent(to)}`} className="font-semibold text-signal-600 underline underline-offset-2">
                add it
              </Link>
              . Reviewers check every suggestion before it joins the dictionary.
            </p>
          </section>
        )}

        {/* ------------------------------------------------------------- miss */}
        {q && results.length === 0 && !sentence && suggestions.length === 0 && (
          <section className="land border-y-2 border-ink-900 py-12">
            <p className="label mb-3 text-signal-500">Not recorded yet</p>
            <p className="display max-w-2xl text-3xl text-ink-900 sm:text-4xl">
              No {toLang?.name} word for {q} yet
            </p>
            <p className="mt-5 max-w-xl text-ink-700">
              That is a real gap, not an error. We have written it down, and if you know the
              word you would be the first to record it.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href={`/contribute/gaps?lang=${encodeURIComponent(to)}`}
                className="btn-primary"
              >
                Add it in {toLang?.name}
              </Link>
              <Link href={`/explore?q=${encodeURIComponent(q)}`} className="btn-secondary">
                Search every language
              </Link>
            </div>
            {machineBox && <div className="mt-10">{machineBox}</div>}
          </section>
        )}

        {outcome && !outcome.ok && (
          <p role="alert" className="border border-signal-200 bg-signal-50 px-4 py-3 text-sm font-semibold text-signal-700">
            {outcome.error}
          </p>
        )}

        {/* -------------------------------------------------------- empty state */}
        {!q && (
          <section>
            <h2 className="mark display mb-3 text-2xl">Try one of these</h2>
            <p className="mb-6 max-w-xl text-ink-700">
              Most translation tools only go to and from English. This one moves between
              Kenyan languages directly, using a shared meaning where both languages have
              recorded one.
            </p>
            <ul className="reveal-rows border-t border-ink-200">
              {[
                { q: 'Aheri', from: 'luo', to: 'sw', gloss: 'I love you, Dholuo to Kiswahili' },
                { q: 'maji', from: 'sw', to: 'ki', gloss: 'water, Kiswahili to Kikuyu' },
                { q: 'Nade?', from: 'luo', to: 'en', gloss: 'a greeting, Dholuo to English' },
                { q: 'mother', from: 'en', to: 'luo', gloss: 'English to Dholuo' },
              ].map((example) => (
                <li key={`${example.q}-${example.to}`} className="border-b border-ink-200">
                  <Link
                    href={`/translate?from=${example.from}&to=${example.to}&q=${encodeURIComponent(example.q)}`}
                    className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5 transition-colors hover:text-signal-600"
                  >
                    <span className="text-lg font-semibold text-ink-900">{example.q}</span>
                    <span className="label text-ink-500">{example.gloss}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="mt-14 max-w-xl text-sm text-ink-600">
          Translation quality depends entirely on how much each language has recorded.{' '}
          <Link
            href="/trending"
            className="font-semibold text-signal-600 underline underline-offset-2"
          >
            See where the gaps are
          </Link>
          .
        </p>
      </main>
    </div>
  )
}
