'use client'

import { useSyncExternalStore } from 'react'
import Link from 'next/link'
import {
  getServerChoiceSnapshot,
  readAnalyticsChoice,
  resetAnalyticsChoice,
  saveAnalyticsChoice,
  subscribeAnalyticsChoice,
} from '@/lib/analytics-consent'

// Asks once, remembers the answer, and stays out of the way. Both buttons
// look the same on purpose: saying no should be as easy as saying yes.

const BUTTON =
  'min-h-10 border border-ink-500 px-4 text-sm font-semibold text-paper transition-colors hover:border-paper'

export function CookieBanner() {
  const choice = useSyncExternalStore(
    subscribeAnalyticsChoice,
    readAnalyticsChoice,
    getServerChoiceSnapshot
  )

  // Only an explicit "not decided yet" opens the banner. The server value is
  // 'unknown', so nothing flashes before the browser has been asked.
  if (choice !== null) return null

  return (
    <div
      role="region"
      aria-label="Cookie choice"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-ink-800 bg-ink-900 text-paper shadow-2xl"
    >
      {/* Kept to one slim bar: on a phone the old one covered half the screen,
        * often right over the translation someone had just asked for. */}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2.5 px-4 py-3 sm:px-6">
        <p className="text-sm leading-snug text-ink-300">
          May we count visits with analytics cookies? They never identify you.{' '}
          <Link href="/privacy" className="font-semibold text-paper underline underline-offset-2">
            Privacy
          </Link>
        </p>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={() => saveAnalyticsChoice('denied')} className={BUTTON}>
            No Thanks
          </button>
          <button type="button" onClick={() => saveAnalyticsChoice('granted')} className={BUTTON}>
            Allow Analytics
          </button>
        </div>
      </div>
    </div>
  )
}

/** Footer link that reopens the banner so a choice can be changed later. */
export function CookieSettingsButton({ className }: { className?: string }) {
  return (
    <button type="button" onClick={resetAnalyticsChoice} className={className}>
      Cookie Settings
    </button>
  )
}
