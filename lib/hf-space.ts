// Calls one of LughaKonnect's private Hugging Face Spaces (services/*-space/).
// Server only: needs HF_TOKEN.

/**
 * Ask a Space and wait for its answer. A Space that has been asleep takes a
 * minute or two to wake, so the wait is long.
 */
export async function callSpace(url: string, data: unknown[], timeoutMs = 120_000): Promise<string> {
  const token = process.env.HF_TOKEN
  if (!token) throw new Error('The Space is not configured.')
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const signal = AbortSignal.timeout(timeoutMs)

  const start = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ data }), signal })
  if (!start.ok) throw new Error(`Space returned ${start.status}`)
  const { event_id } = (await start.json()) as { event_id?: string }
  if (!event_id) throw new Error('Space did not accept the request')

  const stream = await fetch(`${url}/${event_id}`, { headers, signal })
  const lines = (await stream.text()).trim().split('\n')
  const kind = lines.filter((l) => l.startsWith('event:')).pop()?.slice(6).trim()
  const answer = lines.filter((l) => l.startsWith('data:')).pop()?.slice(5).trim()
  if (kind !== 'complete' || !answer) {
    // An "error" event carries the reason, e.g. "ZeroGPU quota exceeded".
    throw new Error(`Space ${kind ?? 'gave no answer'}: ${String(answer ?? '').slice(0, 300)}`)
  }
  const [value] = JSON.parse(answer) as [string]
  return String(value ?? '').trim()
}
