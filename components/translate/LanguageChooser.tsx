'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { languageColour } from '@/lib/constants/language-colours'
import type { TranslatableLanguage } from '@/lib/public-site'

/**
 * The coloured bar across the top of a Translate panel, and the mosaic of
 * language tiles it opens. A tile is a whole language at a glance: its colour,
 * the name, what its speakers call it and how many words it has. On a phone
 * the tiles rise from the bottom of the screen, within reach of a thumb.
 */
export default function LanguageChooser({
  languages,
  value,
  onChange,
  side,
}: {
  languages: TranslatableLanguage[]
  value: string
  onChange: (code: string) => void
  side: 'From' | 'Into'
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const barRef = useRef<HTMLButtonElement | null>(null)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  const current = languages.find((l) => l.code === value) ?? null
  const colour = languageColour(value)

  useEffect(() => {
    if (!open) return
    sheetRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"], button')?.focus()
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        barRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const choose = (code: string) => {
    setOpen(false)
    barRef.current?.focus()
    if (code !== value) onChange(code)
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={barRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="lang-bar"
        style={{ background: colour.bg, color: colour.ink ? '#12100E' : '#FFFFFF' }}
      >
        <span className="min-w-0">
          <span className="lang-bar-side">{side}</span>
          <span className="lang-bar-name">{current?.name ?? 'Choose'}</span>
        </span>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className={`lang-bar-chevron ${open ? 'rotate-180' : ''}`}>
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
        </svg>
      </button>

      {open && (
        <>
          <div className="lang-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
          <div ref={sheetRef} role="dialog" aria-modal="false" aria-labelledby={titleId} className="lang-sheet">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <p id={titleId} className="label text-ink-600">
                Translate {side.toLowerCase()}
              </p>
              <button type="button" onClick={() => setOpen(false)} className="label text-ink-600 underline underline-offset-4 sm:hidden">
                Close
              </button>
            </div>
            <ul className="lang-tiles">
              {languages.map((language, i) => {
                const c = languageColour(language.code)
                const chosen = language.code === value
                return (
                  <li key={language.code} style={{ '--i': i } as React.CSSProperties}>
                    <button
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => choose(language.code)}
                      className="lang-tile"
                      style={{ background: c.bg, color: c.ink ? '#12100E' : '#FFFFFF' }}
                    >
                      <span className="lang-tile-name">{language.name}</span>
                      {language.nativeName && language.nativeName !== language.name && (
                        <span className="lang-tile-native">{language.nativeName}</span>
                      )}
                      <span className="lang-tile-count">
                        {language.entries > 0 ? `${language.entries.toLocaleString()} words` : 'Sentences only'}
                      </span>
                      {chosen && (
                        <span className="lang-tile-check" aria-hidden="true">
                          <svg width="14" height="14" viewBox="0 0 14 14">
                            <path d="M2 7.5 5.5 11 12 3.5" fill="none" stroke="currentColor" strokeWidth="2.4" />
                          </svg>
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  )
}
