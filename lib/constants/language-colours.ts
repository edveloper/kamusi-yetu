// Each language's own colour, used where a language is the thing being chosen
// or shown: Translate's panels and tiles first. Taken from the bright set on
// Eddie's other work (MeMo's rooms), so the site gains colour without leaving
// its ink and paper. `ink` says whether text on the colour is dark; every pair
// passes 4.5:1 for the bold large text it carries.

export type LanguageColour = { bg: string; ink: boolean }

const COLOURS: Record<string, LanguageColour> = {
  sw: { bg: '#0F6E67', ink: false }, // teal
  luo: { bg: '#C21D52', ink: false }, // magenta
  ki: { bg: '#2F6A3E', ink: false }, // forest
  kal: { bg: '#F29E21', ink: true }, // marigold
  dav: { bg: '#7F3F98', ink: false }, // plum
  kam: { bg: '#F45B30', ink: true }, // coral
  som: { bg: '#27AAE1', ink: true }, // sky
  mas: { bg: '#A81424', ink: false }, // shuka red
  en: { bg: '#1E1A17', ink: false }, // ink
}

const SPARE: LanguageColour[] = [
  { bg: '#5F9B94', ink: true },
  { bg: '#D6A85C', ink: true },
  { bg: '#397873', ink: false },
]

export function languageColour(code: string): LanguageColour {
  if (COLOURS[code]) return COLOURS[code]
  let n = 0
  for (const ch of code) n = (n * 31 + ch.charCodeAt(0)) >>> 0
  return SPARE[n % SPARE.length]
}
