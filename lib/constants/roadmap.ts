// Where LughaKonnect is going, in the order it is being done. Shown on the
// home page and About (components/status/Roadmap.tsx). No figures here: the
// numbers live in lib/platform-status.ts so they cannot go stale in two places.
//
// Direction since November 2026: machine translation first, because whole
// sentences in your own language are what bring speakers in, and every
// correction they make is training data. Words and voice grow alongside.

export type RoadmapPhase = { key: 'done' | 'now' | 'next' | 'later'; title: string; items: string[] }

export const ROADMAP: RoadmapPhase[] = [
  {
    key: 'done',
    title: 'Done',
    items: [
      'Sentence translation for Dholuo and Kikuyu, trained on our own sentence pairs and tested on sentences it never saw.',
      'Early translation for Taita and Kalenjin.',
      'Trained translation for Somali, and early translation for Kamba and Maasai.',
      'A Listen button that reads machine translations aloud in Kiswahili, Dholuo, Kikuyu, Somali, Kalenjin, Taita and Kamba.',
      'Word translation for every language on the site. Over 2,000 Dholuo words checked by a speaker, and suggested words for Kikuyu, Taita, Kalenjin, Kamba, Somali and Maasai waiting for review.',
    ],
  },
  {
    key: 'now',
    title: 'Now',
    items: [
      'Kamba and Taita speakers checking the suggested words first, then Kikuyu, Kalenjin and Somali.',
      'Testing whether translating straight between Dholuo and Kikuyu or Kalenjin beats going through Kiswahili. So far it is about even.',
      'Linking more English words to Kiswahili ones, so looking up a word from English works as well as from Kiswahili.',
    ],
  },
  {
    key: 'next',
    title: 'Next',
    items: [
      'Taveta, once field sessions give it sentence pairs. Then Ekegusii and the Luhya languages.',
      'Field sessions in Taita Taveta County with Taita, Taveta and Kamba speakers.',
      'The first recordings, each with the speaker\'s consent kept word for word.',
    ],
  },
  {
    key: 'later',
    title: 'Later',
    items: [
      'Speech. Recognising spoken Kenyan languages, and voices built from recordings of speakers who agreed to it.',
      'Open downloads of the words, sentence pairs and recordings for anyone building tools.',
      'Translation straight between two Kenyan languages, without going through Kiswahili.',
    ],
  },
]
