# One study clock with Daily

Start, Pause and Save here do the same in Daily, and the other way round. The
time counts once, in Daily.

## Setting it up

1. Daily: Lernen, Fächer und Ziele, "Eine Uhr mit LearnHarness", create a code.
2. Here: Settings, Second Brain, "Lernuhr mit Daily", paste it.

The code is `<address>#<key>`. It is stored in `data/daily-link.json` (mode 0600)
and never sent back to the window. The key can do nothing in Daily but move this
clock. "Trennen" unlinks.

## How it works

- `src/server/daily-link.ts` asks Daily's server for the next change and lets the
  question wait (25 s). Clicks here are sent at once; the last one is repeated
  until Daily has heard it.
- `src/server/study-timer.ts` (`followDaily`, `tell`) turns Daily's changes into
  timer changes. `src/core/study-timer.ts` holds the rules.
- Subjects match by whole word: "INTSEC Klausur 2027" is Daily's "INTSEC". A
  subject Daily does not know runs here only.

## Never twice

Time is marked `daily` only after Daily's page confirmed that it is counting.
Marked sessions are left out of `timer.sessions` in the brain export; all other
time reaches Daily through that export as before. A run that was already going
when Daily joined is split at that moment.

## What is different while linked

- No pause after 20 minutes without input (Paul learns on paper too). Daily
  stops both clocks when the Mac locks or sleeps.
- Daily unreachable, closed or not linked: the timer works as it always did.
