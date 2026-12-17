'use client'

import { useEffect, useRef, useState } from 'react'

// Reads a machine translation aloud (app/api/speech). The clip is made on the
// first press and saved, so later presses are quick.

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
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={press}
          aria-disabled={state === 'making'}
          className="border border-ink-900 px-4 py-2 text-sm font-semibold text-ink-900 hover:bg-ink-900 hover:text-paper"
        >
          {state === 'making' ? 'Preparing' : state === 'playing' ? 'Stop' : 'Listen'}
        </button>
        <span className="label text-ink-500">Computer voice</span>
      </div>
      <div aria-live="polite">
        {slow && (
          <p className="mt-2 text-sm text-ink-500">
            The voice sleeps when it is quiet. Waking it can take a minute or two.
          </p>
        )}
        {error && <p className="mt-2 text-sm font-semibold text-signal-700">{error}</p>}
      </div>
    </div>
  )
}
