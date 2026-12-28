'use client'

import { useEffect, useRef, useState } from 'react'

// Reads a machine translation aloud (app/api/speech). The clip is made on the
// first press and saved, so later presses are quick. While it plays, five bars
// move inside the button, so it is clear where the sound is coming from.

type State = 'idle' | 'making' | 'ready' | 'playing'

const PROBLEM: Record<string, string> = {
  quota: 'The voice has used its free allowance for today. Try again in a few hours.',
  unclear: 'The voice could not say this one clearly. Try again.',
  busy: 'The voice is busy right now. Try again in a few minutes.',
}

export default function ListenButton({ id }: { id: string }) {
  const [state, setState] = useState<State>('idle')
  const [slow, setSlow] = useState(false)
  const [error, setError] = useState('')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const goneRef = useRef(false)

  useEffect(() => {
    goneRef.current = false
    return () => {
      goneRef.current = true
      audioRef.current?.pause()
    }
  }, [])

  const play = async () => {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = 0
    try {
      await audio.play()
    } catch {
      // Some phones refuse sound that starts long after the press. The clip is
      // loaded now, so the next press plays at once.
      if (!goneRef.current) setState('ready')
    }
  }

  const press = async () => {
    if (state === 'making') return
    if (state === 'playing') {
      audioRef.current?.pause()
      return
    }
    if (audioRef.current) return play()

    setState('making')
    setError('')
    const timer = setTimeout(() => setSlow(true), 8000)
    try {
      const res = await fetch('/api/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const json = await res.json().catch(() => ({}))
      if (goneRef.current) return
      if (!res.ok || !json.url) throw new Error(PROBLEM[json.error] ?? '')
      const audio = new Audio(json.url)
      audio.onplay = () => setState('playing')
      audio.onpause = () => setState('ready')
      audio.onended = () => setState('ready')
      audio.onerror = () => {
        // The link may have expired. Ask for a new one next time.
        audioRef.current = null
        setState('idle')
        setError('The clip did not load. Try again.')
      }
      audioRef.current = audio
      await play()
    } catch (err) {
      if (goneRef.current) return
      setState('idle')
      setError((err instanceof Error && err.message) || 'The voice is not answering right now. Try again in a minute.')
    } finally {
      clearTimeout(timer)
      if (!goneRef.current) setSlow(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={press}
        aria-disabled={state === 'making'}
        aria-label={state === 'playing' ? 'Stop' : 'Listen, computer voice'}
        className={`answer-action ${state === 'playing' ? 'answer-action-on' : ''}`}
      >
        {state === 'playing' ? (
          <span className="wave-live flex h-4 items-center gap-[2px]" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} className="block h-full w-[3px] bg-current" style={{ animationDelay: `${i * 110}ms` }} />
            ))}
          </span>
        ) : (
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2 6v4h3l4 3V3L5 6H2Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M11.5 5.5a3.5 3.5 0 0 1 0 5M13.5 3.5a6.4 6.4 0 0 1 0 9" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        )}
        {state === 'making' ? 'Preparing' : state === 'playing' ? 'Stop' : 'Listen'}
      </button>
      {(slow || error) && (
        <p aria-live="polite" className={`basis-full text-sm ${error ? 'font-semibold text-signal-700' : 'text-ink-500'}`}>
          {error || 'The voice sleeps when it is quiet. Waking it can take a minute or two.'}
        </p>
      )}
    </>
  )
}
