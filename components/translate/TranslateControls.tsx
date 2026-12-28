'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { searchSuggestions, type EntrySuggestion } from '@/lib/api/entries'
import type { TranslatableLanguage } from '@/lib/public-site'
import { MACHINE_MAX_CHARS } from '@/lib/translation/machine'
import LanguageChooser from './LanguageChooser'

/**
 * The translator: two panels, what you wrote and what it means, each topped by
 * its language's colour. The result panel is filled on the server (`result`).
 *
 * The typeahead is not a convenience. Translating a word the source language
 * does not have runs the whole engine to arrive at nothing, and the miss then
 * gets attributed to the target language, which is wrong. Suggesting from the
 * source as you type answers that before a request is made.
 */
export default function TranslateControls({
  languages,
  from,
  to,
  q,
  result,
}: {
  languages: TranslatableLanguage[]
  from: string
  to: string
  q: string
  result: ReactNode
}) {
  const router = useRouter()
  const [text, setText] = useState(q)
  const [source, setSource] = useState(from)
  const [target, setTarget] = useState(to)
  const [turned, setTurned] = useState(false)

  const [hints, setHints] = useState<EntrySuggestion[]>([])
  const [checking, setChecking] = useState(false)
  const [searched, setSearched] = useState(false)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  const boxRef = useRef<HTMLDivElement | null>(null)
  const textRef = useRef<HTMLTextAreaElement | null>(null)
  const requestRef = useRef(0)

  const sourceLanguage = languages.find((language) => language.code === source) ?? null
  const targetLanguage = languages.find((language) => language.code === target) ?? null

  const go = useCallback(
    (next: { from?: string; to?: string; q?: string }) => {
      const params = new URLSearchParams()
      const f = next.from ?? source
      const t = next.to ?? target
      const query = next.q ?? text
      if (f) params.set('from', f)
      if (t) params.set('to', t)
      if (query.trim()) params.set('q', query.trim())
      setOpen(false)
      router.push(`/translate?${params.toString()}`, { scroll: false })
    },
    [router, source, target, text]
  )

  // Look the term up in the source language while it is being typed.
  useEffect(() => {
    const term = text.trim()
    if (!term || !sourceLanguage) {
      setHints([])
      setSearched(false)
      return
    }

    const id = ++requestRef.current
    setChecking(true)
    const timer = setTimeout(async () => {
      try {
        const found = await searchSuggestions(term, sourceLanguage.id, 6)
        if (id !== requestRef.current) return
        setHints(found)
        setSearched(true)
        setActive(-1)
      } catch {
        if (id === requestRef.current) setHints([])
      } finally {
        if (id === requestRef.current) setChecking(false)
      }
    }, 220)

    return () => clearTimeout(timer)
  }, [text, sourceLanguage])

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  // The box grows with the text, so a whole sentence stays in view.
  useEffect(() => {
    const box = textRef.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight}px`
  }, [text])

  const swap = () => {
    setTurned((t) => !t)
    setSource(target)
    setTarget(source)
    go({ from: target, to: source })
  }

  // Choosing the language already on the other side swaps the two, rather
  // than asking for a translation from a language into itself.
  const chooseSource = (code: string) => {
    if (code === target) return swap()
    setSource(code)
    go({ from: code })
  }
  const chooseTarget = (code: string) => {
    if (code === source) return swap()
    setTarget(code)
    go({ to: code })
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter translates. Shift and Enter starts a new line.
    if (event.key === 'Enter' && !event.shiftKey && !(open && hints.length > 0 && active >= 0)) {
      event.preventDefault()
      go({})
      return
    }
    if (!open || hints.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => (index + 1) % hints.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => (index <= 0 ? hints.length - 1 : index - 1))
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault()
      const chosen = hints[active]
      setText(chosen.headword)
      go({ q: chosen.headword })
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  // Only for a single word: a sentence is never one entry, and the page shows
  // each of its words instead.
  const nothingFound =
    searched && !checking && hints.length === 0 && text.trim().length > 1 && !/\s/.test(text.trim())

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        go({})
      }}
      className="translator"
    >
      {/* ------------------------------------------------ what you wrote */}
      <div ref={boxRef} className="tr-panel">
        <LanguageChooser languages={languages} value={source} onChange={chooseSource} side="From" />
        <div className="relative flex flex-1 flex-col">
          <label htmlFor="translate-q" className="sr-only">
            Text to translate
          </label>
          <textarea
            ref={textRef}
            id="translate-q"
            rows={2}
            enterKeyHint="go"
            maxLength={MACHINE_MAX_CHARS}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            role="combobox"
            aria-expanded={open && hints.length > 0}
            aria-controls="translate-hints"
            lang={source}
            placeholder={sourceLanguage ? `Type in ${sourceLanguage.name}` : 'Type here'}
            className="tr-input"
          />
          {text && (
            <button
              type="button"
              onClick={() => {
                setText('')
                setOpen(false)
                textRef.current?.focus()
              }}
              aria-label="Clear"
              className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center text-ink-500 hover:text-ink-900"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <path d="M2 2l10 10M12 2 2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          )}

          {open && hints.length > 0 && (
            <ul id="translate-hints" role="listbox" className="tr-hints">
              {hints.map((hint, index) => (
                <li key={hint.id} role="option" aria-selected={index === active}>
                  <button
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => {
                      setText(hint.headword)
                      go({ q: hint.headword })
                    }}
                    className={`flex w-full items-baseline justify-between gap-4 border-b border-ink-100 px-4 py-2.5 text-left ${
                      index === active ? 'bg-paper-warm' : ''
                    }`}
                  >
                    <span className="font-semibold text-ink-900">{hint.headword}</span>
                    <span className="truncate text-sm text-ink-500">{hint.primary_definition}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-auto flex items-center justify-between gap-3 px-4 pb-4 pt-2">
            <span className="label text-ink-500" aria-live="polite">
              {text.length > MACHINE_MAX_CHARS - 80 ? `${text.length} of ${MACHINE_MAX_CHARS}` : 'Enter to translate'}
            </span>
            <button type="submit" className="tr-go">
              Translate
            </button>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------- swap */}
      <div className="tr-swap-slot">
        <button type="button" onClick={swap} aria-label="Swap languages" title="Swap languages" className="tr-swap">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" className={`transition-transform duration-300 ${turned ? 'rotate-180' : ''}`}>
            <path d="M2 6h13m0 0-3.5-3.5M15 6l-3.5 3.5M16 12H3m0 0 3.5-3.5M3 12l3.5 3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
          </svg>
        </button>
      </div>

      {/* ---------------------------------------------- what it means */}
      <div className="tr-panel">
        <LanguageChooser languages={languages} value={target} onChange={chooseTarget} side="Into" />
        <div className="flex-1 px-4 pb-5 pt-4 sm:px-5" aria-live="polite">
          {result}
        </div>
      </div>

      {/* The word is not in the source language at all. Say so here, before a
        * request is made, and ask for it in the language it is missing from. */}
      {nothingFound && sourceLanguage && (
        <div className="tr-note">
          <p className="text-[0.9375rem] text-ink-700">
            <strong className="text-ink-900">{sourceLanguage.name}</strong> has no entry for{' '}
            <strong className="text-ink-900">{text.trim()}</strong> yet, so there may be nothing to translate from.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
            <Link href={`/contribute?lang=${source}`} className="text-sm font-semibold text-signal-600 underline underline-offset-4">
              Add it in {sourceLanguage.name}
            </Link>
            {targetLanguage && (
              <Link href={`/explore?q=${encodeURIComponent(text.trim())}`} className="text-sm font-semibold text-ink-600 underline underline-offset-4">
                Look for it in every language
              </Link>
            )}
          </div>
        </div>
      )}
    </form>
  )
}
