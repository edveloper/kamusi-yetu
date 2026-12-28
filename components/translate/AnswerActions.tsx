'use client'

import { useEffect, useRef, useState } from 'react'
import ListenButton from './ListenButton'

// Under every translation: hear it, copy it, send it. Share opens the phone's
// own share sheet where there is one; elsewhere it copies the page's link.

export default function AnswerActions({ text, listenId }: { text: string; listenId?: string | null }) {
  const [done, setDone] = useState<'' | 'copied' | 'link'>('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const flash = (what: 'copied' | 'link') => {
    setDone(what)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setDone(''), 2200)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      flash('copied')
    } catch {
      // Old browsers and some in-app browsers refuse; nothing useful to say.
    }
  }

  const share = async () => {
    const url = window.location.href
    if (navigator.share) {
      try {
        await navigator.share({ text: `${text}\n`, url })
      } catch {
        // Closing the share sheet lands here. Not an error.
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      flash('link')
    } catch {}
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {listenId && <ListenButton id={listenId} />}
      <button type="button" onClick={copy} className="answer-action">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="5" y="5" width="9" height="9" stroke="currentColor" strokeWidth="1.5" />
          <path d="M11 5V2H2v9h3" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        Copy
      </button>
      <button type="button" onClick={share} className="answer-action">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 10V2m0 0L4.5 5.5M8 2l3.5 3.5M3 9v5h10V9" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        Share
      </button>
      <span role="status" aria-live="polite" className="label text-good">
        {done === 'copied' ? 'Copied' : done === 'link' ? 'Link copied' : ''}
      </span>
    </div>
  )
}
