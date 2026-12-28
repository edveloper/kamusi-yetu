import { languageColour } from '@/lib/constants/language-colours'

/** A language named small, in the same colour as its bar in the translator. */
export default function LangChip({ code, name }: { code: string; name: string }) {
  const colour = languageColour(code)
  return (
    <span className="lang-chip" style={{ background: colour.bg, color: colour.ink ? '#12100E' : '#FFFFFF' }}>
      {name}
    </span>
  )
}
