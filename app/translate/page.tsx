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
import LangChip from '@/components/translate/LangChip'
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
  const fromName = fromLang?.name ?? from
  const toName = toLang?.name ?? to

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

  // What goes in the right-hand panel: the answer, or plainly that there is none.
  const result = !q ? (
    <div className="flex h-full min-h-[8rem] flex-col justify-center">
      <p className="text-xl text-ink-400">The translation appears here.</p>
      <p className="mt-2 max-w-sm text-sm text-ink-500">
        A word, a phrase or a whole sentence. Tap a coloured bar to change language.
      </p>
    </div>
  ) : best ? (
    <div>
      {best.target_entry_id ? (
        <Link
          href={`/entry/${best.target_entry_id}`}
          className="vt-answer land headword block break-words text-5xl text-ink-900 transition-colors hover:text-signal-600 sm:text-6xl"
          lang={to}
        >
          {best.translation}
        </Link>
      ) : (
        <p className="vt-answer land headword break-words text-5xl text-ink-900 sm:text-6xl" lang={to}>
          {best.translation}
        </p>
      )}
      <div className="land land-late mt-4 flex flex-wrap items-center gap-x-2 gap-y-2">
        <span className="border border-ink-900 bg-ink-900 px-2.5 py-1 text-xs font-semibold text-paper">
          {PATH_LABEL[best.path_type]}
        </span>
        {(best.via_paths ?? []).slice(1).map((path) => (
          <span key={path} className="border border-ink-300 px-2.5 py-1 text-xs font-semibold text-ink-600">
            Also {PATH_LABEL[path].charAt(0).toLowerCase() + PATH_LABEL[path].slice(1)}
          </span>
        ))}
      </div>
      <p className="land land-late mt-3 max-w-md text-sm text-ink-600">{PATH_NOTE[best.path_type]}</p>
      <div className="land land-late mt-4">
        <AnswerActions text={best.translation} />
      </div>
    </div>
  ) : suggestions.length > 0 ? (
    <div>
      <p className="vt-answer land headword break-words text-5xl text-ink-900 sm:text-6xl" lang={to}>
        {suggestions[0].translation}
      </p>
      <div className="land land-late mt-4 flex flex-wrap items-center gap-2">
        <span className="border border-signal-500 px-2.5 py-1 text-xs font-semibold text-signal-600">Suggested Word</span>
        {suggestions[0].via && (
          <span className="border border-ink-300 px-2.5 py-1 text-xs font-semibold text-ink-600">
            {suggestions[0].via === 'swahili' ? 'Via Kiswahili' : 'Via English'}
          </span>
        )}
      </div>
      <p className="land land-late mt-3 max-w-md text-sm text-ink-600">{SUGGESTED_NOTE}</p>
      <div className="land land-late mt-4">
        <AnswerActions text={suggestions[0].translation} />
      </div>
    </div>
  ) : machineBox ? (
    machineBox
  ) : outcome && !outcome.ok ? (
    <p role="alert" className="text-sm font-semibold text-signal-700">{outcome.error}</p>
  ) : (
    <div>
      <p className="label mb-2 text-signal-600">Not recorded yet</p>
      <p className="display text-3xl text-ink-900">
        {sentence ? `No checked ${toLang?.name} translation yet` : `No ${toLang?.name} word for ${q} yet`}
      </p>
      <p className="mt-3 max-w-md text-sm text-ink-600">
        {sentence
          ? 'Below is each word on its own, and real sentences like it.'
          : 'That is a real gap, not an error. We have written it down.'}
      </p>
      {!sentence && (
        <Link href={`/contribute/gaps?lang=${encodeURIComponent(to)}`} className="tr-go mt-5 inline-flex items-center">
          Add it in {toLang?.name}
        </Link>
      )}
    </div>
  )

  return (
    <div className="min-h-screen bg-paper">
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
        {q ? (
          <h1 className="sr-only">
            {toLang?.name ?? to} translation of &ldquo;{q}&rdquo;
          </h1>
        ) : (
          <div className="mb-8 max-w-3xl sm:mb-10">
            <p className="mark label mb-4 text-signal-600">Translate</p>
            <h1 className="display text-4xl text-ink-900 sm:text-6xl">
              Between <span className="brush">any two</span> Kenyan languages, not just to English
            </h1>
          </div>
        )}

        <TranslateControls languages={languages} from={from} to={to} q={q} result={result} />

        {q && (
          <div className="tr-details mt-10">
            {/* ------------------------------------------- about the answer */}
            {best && (summary || recordings.length > 0) && (
              <section aria-label="About this word" className="tr-card md:col-start-2">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">{summary ? 'Meaning' : 'Hear It'}</h2>
                  <LangChip code={to} name={toName} />
                </div>
                <div className="tr-card-body">
                  {summary?.partOfSpeech && <p className="label mb-2 text-ink-500">{summary.partOfSpeech}</p>}
                  {summary?.definition && <p className="definition text-ink-800">{summary.definition}</p>}
                  {summary && (summary.english || summary.swahili) && (
                    <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3">
                      {summary.english && (
                        <div>
                          <dt className="mb-1"><LangChip code="en" name="English" /></dt>
                          <dd className="text-ink-800">{summary.english}</dd>
                        </div>
                      )}
                      {summary.swahili && (
                        <div>
                          <dt className="mb-1"><LangChip code="sw" name="Kiswahili" /></dt>
                          <dd className="text-ink-800">{summary.swahili}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                  {recordings.length > 0 && (
                    <div className={summary ? 'mt-6 border-t border-ink-100 pt-5' : ''}>
                      {summary && <p className="label mb-3 text-ink-600">Hear It</p>}
                      <Waveform
                        src={recordings[0].url}
                        caption={recordings[0].speakerType === 'native' ? 'First-language speaker' : recordings[0].speakerType ?? undefined}
                      />
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* ---------------------------------------------------- alternates */}
            {alternates.length > 0 && (
              <section aria-label="Other candidates" className="tr-card">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">Other Candidates</h2>
                  <LangChip code={to} name={toName} />
                </div>
                <ul>
                  {alternates.map((candidate, index) => {
                    const inner = (
                      <>
                        <span className="text-lg font-semibold text-ink-900">{candidate.translation}</span>
                        <span className="text-xs text-ink-500">{PATH_LABEL[candidate.path_type]}</span>
                      </>
                    )
                    const row = 'flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3 sm:px-5'
                    return (
                      <li key={`${candidate.translation}-${index}`} className="border-b border-ink-100 last:border-b-0">
                        {candidate.target_entry_id ? (
                          <Link href={`/entry/${candidate.target_entry_id}`} className={`${row} transition-colors hover:bg-paper-warm`}>
                            {inner}
                          </Link>
                        ) : (
                          <div className={row}>{inner}</div>
                        )}
                      </li>
                    )
                  })}
                </ul>
                <p className="border-t border-ink-100 px-4 py-3 text-sm text-ink-600 sm:px-5">
                  More than one word can be right. If one of these is wrong, say so on its entry page.
                </p>
              </section>
            )}

            {/* ------------------------------------------------------ sentence */}
            {sentence && machineBox && (
              <p className="tr-wide max-w-2xl text-[0.9375rem] text-ink-600">
                No speaker has checked a {toName} translation of this whole sentence yet. To help you judge the one above, here
                is each word on its own{similar.length > 0 ? ', and real sentences that say something similar.' : '.'}
              </p>
            )}

            {sentence && breakdown.length > 0 && (
              <section aria-label="Word by word" className="tr-card">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">Word By Word</h2>
                  <span className="flex items-center gap-1.5">
                    <LangChip code={from} name={fromName} />
                    <span aria-hidden="true" className="text-ink-400">→</span>
                    <LangChip code={to} name={toName} />
                  </span>
                </div>
                <ul>
                  {breakdown.map((item, index) => (
                    <li
                      key={`${item.word}-${index}`}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-baseline gap-x-6 border-b border-ink-100 px-4 py-2.5 last:border-b-0 sm:px-5"
                    >
                      <span className="break-words text-ink-600">{item.word}</span>
                      {item.translation ? (
                        item.entryId ? (
                          <Link href={`/entry/${item.entryId}`} className="break-words font-semibold text-ink-900 hover:text-signal-600">
                            {item.translation}
                          </Link>
                        ) : (
                          <span className="break-words font-semibold text-ink-900">
                            {item.translation}
                            {item.suggested && <span className="label ml-2 align-middle text-signal-600">Suggested</span>}
                          </span>
                        )
                      ) : (
                        <span className="text-sm text-ink-500">
                          Not recorded ·{' '}
                          <Link href={`/contribute/gaps?lang=${encodeURIComponent(to)}`} className="font-semibold text-signal-600 underline underline-offset-2">
                            Add it
                          </Link>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="border-t border-ink-100 px-4 py-3 text-sm text-ink-600 sm:px-5">
                  {wordCount > breakdown.length ? `The first ${breakdown.length} words only. ` : ''}
                  A guide to the parts, not a translation. Word order and grammar change between languages.
                </p>
              </section>
            )}

            {sentence && similar.length > 0 && (
              <section aria-label="Real sentences like it" className="tr-card">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">Real Sentences Like It</h2>
                </div>
                <ul>
                  {similar.map((pair) => (
                    <li key={pair.id} className="border-b border-ink-100 px-4 py-4 last:border-b-0 sm:px-5">
                      <p className="flex items-start gap-3">
                        <LangChip code={from} name={fromName} />
                        <span className="text-ink-700">{pair.from}</span>
                      </p>
                      <p className="mt-2 flex items-start gap-3">
                        <LangChip code={to} name={toName} />
                        <span className="font-semibold text-ink-900">{pair.to}</span>
                      </p>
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
                <p className="border-t border-ink-100 px-4 py-3 text-sm text-ink-600 sm:px-5">
                  Chosen because they share words with yours. They may not mean the same thing.
                </p>
              </section>
            )}

            {/* ----------------------------------------------------- suggested */}
            {suggestions.length > 0 && suggestions[0].examples.length > 0 && (
              <section aria-label="Where it was found" className="tr-card">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">Where It Was Found</h2>
                  <LangChip code={to} name={toName} />
                </div>
                <ul>
                  {suggestions[0].examples.map((example) => (
                    <li key={example.text} className="border-b border-ink-100 px-4 py-4 last:border-b-0 sm:px-5">
                      <p className="font-semibold text-ink-900">{example.text}</p>
                      <p className="mt-1 text-ink-600">{example.translation}</p>
                      {example.source && <p className="mt-1 font-mono text-[11px] text-ink-500">{example.source} · CC BY 4.0</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {suggestions.length > 1 && (
              <section aria-label="Other suggestions" className="tr-card">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">Other Suggestions</h2>
                  <LangChip code={to} name={toName} />
                </div>
                <ul>
                  {suggestions.slice(1).map((sw) => (
                    <li key={sw.translation} className="flex flex-wrap items-baseline justify-between gap-x-6 border-b border-ink-100 px-4 py-3 last:border-b-0 sm:px-5">
                      <span className="text-lg font-semibold text-ink-900">{sw.translation}</span>
                      <span className="text-xs text-ink-500">
                        {sw.via === 'swahili' ? 'Via Kiswahili' : sw.via === 'english' ? 'Via English' : 'Suggested'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {suggestions.length > 0 && (
              <p className="tr-wide max-w-2xl text-sm text-ink-600">
                If you speak {toName} and know the right word,{' '}
                <Link href={`/contribute/gaps?lang=${encodeURIComponent(to)}`} className="font-semibold text-signal-600 underline underline-offset-2">
                  add it
                </Link>
                . Reviewers check every suggestion before it joins the dictionary.
              </p>
            )}

            {/* ---------------------------------------------------------- miss */}
            {results.length === 0 && !sentence && suggestions.length === 0 && machineBox && (
              <section className="tr-card tr-wide">
                <div className="tr-card-head">
                  <h2 className="label text-ink-700">Not In The Dictionary Yet</h2>
                  <LangChip code={to} name={toName} />
                </div>
                <div className="tr-card-body flex flex-wrap items-center justify-between gap-4">
                  <p className="max-w-xl text-[0.9375rem] text-ink-700">
                    No speaker has recorded a {toName} word for {q} yet, so the answer above is a machine translation. If you know
                    the word, you would be the first to add it.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Link href={`/contribute/gaps?lang=${encodeURIComponent(to)}`} className="tr-go inline-flex items-center">
                      Add It In {toName}
                    </Link>
                    <Link href={`/explore?q=${encodeURIComponent(q)}`} className="btn-secondary">
                      Search Every Language
                    </Link>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {/* -------------------------------------------------------- empty state */}
        {!q && (
          <section className="mt-16">
            <h2 className="mark label mb-4 text-ink-600">Try one of these</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {[
                { q: 'Aheri', from: 'luo', to: 'sw', gloss: 'I love you, Dholuo to Kiswahili' },
                { q: 'maji', from: 'sw', to: 'ki', gloss: 'water, Kiswahili to Kikuyu' },
                { q: 'Nade?', from: 'luo', to: 'en', gloss: 'a greeting, Dholuo to English' },
                { q: 'Mvua kubwa ilinyesha jana usiku.', from: 'sw', to: 'luo', gloss: 'a whole sentence, Kiswahili to Dholuo' },
              ].map((example) => (
                <li key={`${example.q}-${example.to}`}>
                  <Link
                    href={`/translate?from=${example.from}&to=${example.to}&q=${encodeURIComponent(example.q)}`}
                    className="try-card"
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
          <Link href="/trending" className="font-semibold text-signal-600 underline underline-offset-2">
            See where the gaps are
          </Link>
          .
        </p>
      </main>
    </div>
  )
}
