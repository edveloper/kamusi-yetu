import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getClient } from '@/lib/translation/engine'
import { callSpace } from '@/lib/hf-space'
import { SPEECH_LIVE, canSpeak, voiceFor } from '@/lib/speech/voices'

// Reads a saved machine translation aloud: a saved clip when there is one,
// otherwise a new one from the voice Space (services/voice-space, sql/127).
// It takes the translation's id, never text, so nobody can use it to make the
// voice say whatever they like.

const SPACE_URL = 'https://edveloper-lughakonnect-voice.hf.space/gradio_api/call/speak'
const BUCKET = 'speech'
// New clips across the whole site per ten minutes. They share the translator's
// free GPU allowance. Saved clips are not counted.
const NEW_PER_TEN_MINUTES = 40

export const maxDuration = 150

export async function POST(req: Request) {
  const fail = (error: string, status: number) => NextResponse.json({ error }, { status })
  if (!SPEECH_LIVE) return fail('unavailable', 503)

  const body = (await req.json().catch(() => ({}))) as { id?: string }
  const id = String(body.id ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('Something was missing.', 400)

  const supabase = getClient()
  if (!supabase) return fail('unavailable', 500)

  const { data: row } = await supabase
    .from('machine_translations')
    .select('translation, target_code')
    .eq('id', id)
    .maybeSingle()
  if (!row) return fail('Not found.', 404)

  const text = String(row.translation)
  const code = String(row.target_code)
  const voice = voiceFor(code)
  if (!voice || !canSpeak(text, code)) return fail('No voice for this text.', 400)

  const link = async (path: string) => {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60)
    return data?.signedUrl ?? null
  }

  const textKey = createHash('md5').update(text).digest('hex')
  const { data: saved } = await supabase
    .from('speech_clips')
    .select('storage_path')
    .eq('language_code', code)
    .eq('voice', voice)
    .eq('text_key', textKey)
    .maybeSingle()
  if (saved) {
    const url = await link(saved.storage_path)
    if (url) return NextResponse.json({ url })
  }

  const since = new Date(Date.now() - 10 * 60_000).toISOString()
  const { count, error: countError } = await supabase
    .from('speech_clips')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since)
  // Without the table no clip could be saved, and every press would cost GPU time.
  if (countError) return fail('unavailable', 503)
  if ((count ?? 0) >= NEW_PER_TEN_MINUTES) return fail('busy', 429)

  let audio: Buffer
  try {
    audio = Buffer.from(await callSpace(SPACE_URL, [text, code]), 'base64')
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    console.error('speech', message)
    return fail(/quota/i.test(message) ? 'quota' : 'unavailable', 503)
  }

  // Every try came out unclear. Better silence than a rumble.
  if (audio.length < 1000) return fail('unclear', 503)

  const path = `${code}/${voice.replace('@', '-')}/${textKey}.mp3`
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, audio, { contentType: 'audio/mpeg', upsert: true })
  if (uploadError) return fail('unavailable', 500)
  const { error: rowError } = await supabase
    .from('speech_clips')
    .upsert(
      { language_code: code, voice, text_key: textKey, storage_path: path },
      { onConflict: 'language_code,voice,text_key' }
    )
  if (rowError) console.error('speech row', rowError.message)

  const url = await link(path)
  return url ? NextResponse.json({ url }) : fail('unavailable', 500)
}
