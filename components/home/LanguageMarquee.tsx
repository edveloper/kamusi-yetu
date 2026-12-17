import Link from 'next/link'
import type { LanguageState } from '@/lib/public-site'

/**
 * A moving list of every language in the corpus.
 *
 * This earns its motion because it is showing something true. The breadth is
 * the argument, and a static grid of names reads as a list while this reads
 * as a roll call. Names with no recording yet are marked, so the row is also a
 * status report rather than decoration.
 *
 * Two rows travelling in opposite directions at different speeds, because a
 * single band scrolling one way looks like a stock ticker.
 *
 * The loop slides by half the track, so each half must be wider than the screen
 * or the band runs out of names. A short row is repeated to fill it.
 */
const NAMES_PER_HALF = 36 // wide enough for a 4K screen
const SECONDS_PER_NAME = [2.7, 4.2] // one speed per row

export default function LanguageMarquee({ languages }: { languages: LanguageState[] }) {
  if (languages.length === 0) return null

  const half = Math.ceil(languages.length / 2)
  const rows = [languages.slice(0, half), languages.slice(half)]

  return (
    <div
      className="marquee-host overflow-hidden border-y border-ink-800 bg-ink-900 py-5"
      aria-label={`${languages.length} languages in the corpus`}
    >
      {rows.filter((row) => row.length > 0).map((row, index) => {
        const perHalf = Math.ceil(NAMES_PER_HALF / row.length)
        return (
        <div
          key={index}
          className={`marquee ${index === 1 ? 'marquee-reverse mt-3' : ''}`}
          style={{ animationDuration: `${perHalf * row.length * SECONDS_PER_NAME[index]}s` }}
        >
          {/* Only the first copy is real; the rest are hidden from screen readers and Tab. */}
          {Array.from({ length: perHalf * 2 }, (_, copy) => (
            <div key={copy} className="flex shrink-0 items-center" aria-hidden={copy > 0 || undefined}>
              {row.map((language) => (
                <Link
                  key={`${copy}-${language.id}`}
                  href={`/explore?language=${language.id}`}
                  prefetch={copy === 0 ? undefined : false}
                  tabIndex={copy === 0 ? undefined : -1}
                  className="group flex shrink-0 items-center gap-3 px-5"
                >
                  <span className="display text-2xl text-paper transition-colors group-hover:text-signal-300 md:text-3xl">
                    {language.name}
                  </span>
                  {/* A recorded language gets a small waveform, an unrecorded one
                    * gets nothing. The absence carries the point without a label
                    * repeating "no voice" thirty times across the row. */}
                  {language.recordings > 0 && (
                    <span
                      aria-label={`${language.recordings} recordings`}
                      className="flex shrink-0 items-end gap-[2px]"
                    >
                      {[5, 9, 6, 11, 7].map((h, i) => (
                        <span
                          key={i}
                          className="block w-[2px] bg-signal-300"
                          style={{ height: `${h}px` }}
                        />
                      ))}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          ))}
        </div>
        )
      })}
    </div>
  )
}
