# 3BLD trainer

A local-first trainer for 3×3 blindfolded memo: sticker recognition, letter
pairs, tracing, full memo, and the analytics that tell you which of those is
actually costing you time.

Speffz lettering throughout. Everything runs in the browser, and every rep is
stored in `localStorage` — no account, no server, no network calls.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # vitest, 760+ tests
npm run build      # tsc -b && vite build
npm run lint       # oxlint
```

## The drills

Each trainer is a folder under `src/trainers/` registered in
`src/trainers/registry.ts`, and its id doubles as its route: `#/<id>`.

| Route | What it does |
| --- | --- |
| `#/sticker-recognition` | A sticker lights up on the cube; type its Speffz letter. One keypress, no Enter. Solved or scrambled cube. |
| `#/reverse-recognition` | A letter is shown; click that sticker on the cube. |
| `#/snap` | Blank screen → Space → sticker. First response only, on a deadline. Keyboard or voice. |
| `#/keyboard-floor` | A giant letter; press that letter. Measures the part of a typed rep that is not recognition. |
| `#/letter-pairs` | Your word for every pair — dictionary, recall both ways, rapid mode, sequences. |
| `#/pair-encoding` | Trace a real scramble, then encode the pairs it gives you into your words. |
| `#/tracing` | Scramble in, target sequence out — timed, per-target or in one go. |
| `#/memo` | Memorise a scramble, hold it through a retention delay, recall it. |
| `#/sub30` | Full-cube memo against a target time, with a speed ladder. |
| `#/accuracy-sets` | A run of 5, 10 or 20 memos scored together — median, spread, perfect recalls. |
| `#/dashboard` | Session and weekly trends, milestone ladder, today's attempts. |
| `#/bottleneck` | Which sub-skill is costing the most seconds, with the drill that fixes it. |
| `#/weakness-drill` | One button: a prioritised session plan built from what you are actually bad at. |
| `#/data-export` | Download everything as JSON or CSV, or merge a backup back in. |
| `#/settings` | Buffers, the recognition benchmark and keyboard floor, targets, weakness detection, danger zone. |

Drills are deep-linkable through the query contract in `src/app/router.ts` —
`#/sticker-recognition?type=corner&weak=1`, `?letters=NQSW&count=20`, and so
on. The analytics screens hand you those links rather than telling you to go
and set the drill up yourself.

## What the recognition numbers mean

A typed rep in this app measures four things end to end:

```
see the sticker → recognise the letter → start the finger → press the key
└──────────────── the skill ───────────┘└─── the keyboard tax ──────────┘
```

Only the first half is memo. The second half is a constant you pay in the
trainer and never pay on the cube: during a solve the letter arrives and you
carry straight on tracing, with no key to find.

So the benchmark — `src/analytics/benchmarks.ts`, and the default
`recognitionTargetMs` — is **median under 1.0s typed, with very few reps past
1.5s**. Not sub-0.5s: at a 0.35s keyboard floor that would be asking for about
0.15s of actual recognition, which is not a target, it is a coin flip. The
bands are `reflex` ≤0.5s, `excellent` ≤0.7s, `on target` ≤1.0s, `developing`
≤1.5s, `deriving` above that.

The goal is a **pair**, not one number, because either half alone can be passed
by the wrong habit. A median under 1.0s says the common case is recalled; a
derivation share under 10% says there is no small set of letters you are still
reasoning out. A set that is quick on twenty letters and stalls for two seconds
on the other four has a fine median and a derivation problem.

### The keyboard floor

The tax is not a constant you can look up — it depends on the person and the
keyboard — so `#/keyboard-floor` measures it: a giant letter, the same letter
pressed, a hundred times. There is nothing to recognise, so the median is your
visual + motor floor.

The drill is boring on purpose, and two details are load-bearing. Cards are
separated by a randomised 150–450ms blank, because a letter that appears the
instant you press a key becomes a rhythm you type to rather than read; a key
pressed during the blank is a false start and the card is discarded. And the
floor is the median of the **correct** reps only — a fumble is a different
event from a slow hit, and a floor is the best the hand can do, not an average
over mis-hits. Fewer than 30 correct reps, or a median outside 100–1200ms, is
not saved at all.

Once measured, the floor is subtracted wherever it clarifies a number: the
session summary and the all-time stats print `0.85s typed ≈ 0.50s recognition
+ 0.35s keyboard`, and the snap and no-derivation drills set their "instant"
threshold to *your floor plus ~350ms of thinking* rather than to a flat number.
The subtraction is an estimate — the stages overlap, so real mental time is a
little larger than the difference — but it is the right shape of answer: no
amount of drilling stickers will move the keyboard half.

### And then tracing

Once typed recognition is on target, single stickers stop being the useful
measurement and **tracing pace** takes over. `#/tracing` reports seconds per
target and `#/dashboard` carries the ladder (1.5 → 1.2 → 1.0 → 0.8s/target,
over the last five correct traces). A 10-target trace in 8 seconds is 0.8s per
target *including* finding the next piece, reading its sticker and moving your
eyes on — far closer to what memo actually is than whether a `K` can be typed
in 480ms.

## Snap recognition

Sticker recognition measures how fast you can *produce* a letter, which a
sticker → face → piece → position derivation can do in about a second. That
looks acceptable in a normal drill, which is why the habit survives. `#/snap`
is built to make it visible instead.

The screen is blank; Space (or an automatic timer) releases one sticker after a
randomised 220–620ms; your first response closes the card. Three things do the
work:

- **A deadline.** Nothing by 1.5s is scored as a miss, so a slow derivation
  cannot be banked as a success.
- **Three outcomes, not two.** Correct *and* inside the snap threshold is a
  `snap`. Correct but slower is `hesitant` — a rep you did not actually know.
  Then `miss` and `timeout`. The headline number is the **snap rate**, which
  neither accuracy nor mean latency can stand in for.
- **First response only.** "R… no, A!" scores as R, from the keyboard or the
  microphone. Grading the eventual answer would train searching through
  candidates, which is the habit being removed.

A letter pressed before the sticker is up is a false start: that round is
thrown away rather than scored, so the random reveal cannot be pre-empted. The
cube is never unmounted between cards — it is built during the blank interval
and only revealed at the reveal, so the measured latency contains no render
work.

Voice answers use the Web Speech API (Chrome only; Chrome transcribes in the
cloud, so it needs the mic and a connection). `voice.ts` maps what a dictation
engine actually returns — "bee", "sea", "are", "double u", and the NATO words —
onto Speffz letters, first token wins. The latency comes from the `speechstart`
event rather than from the transcript, so it measures when you began speaking,
not when the service finished thinking. Keyboard answers keep working
throughout.

Reps are logged under their own `snap` mode, so these latencies never average
in with self-paced recognition reps, and the all-time stats, weak-letter
detection and `?weak=1` deep links all work on them unchanged.

## Weakness detection

"Weak" is what drives the weak-only drills, the ×3 weighting, and the session
planner, so it has to stay a short, actionable list. Two thresholds decide it,
over a trailing window of reps (default 20): an accuracy floor and a latency
ceiling.

The catch with fixed thresholds is that while you are still slow overall,
*everything* crosses them and "weak" stops meaning anything. So by default the
thresholds are **relative**: `weakCutoffs()` in `src/analytics/stats.ts`
derives them from the population being judged.

```
latency  cutoff = max(ceiling, p(1 − weakestFraction) of the recent means)
accuracy cutoff = min(floor,   p(weakestFraction)     of the recent accuracies)
```

The `max`/`min` make this one-sided: a relative cutoff can only ever be laxer
than your configured target, never stricter. Nothing that already meets your
target gets flagged because a neighbour is faster — but when the whole set is
off target, you get its worst slice (default 25%) instead of all of it. Each
peer group is judged separately: corner letters against corner letters, edges
against edges, pairs against pairs, and one session's cards against that
session. Below four items with reps there is no meaningful percentile, so it
falls back to the fixed thresholds.

Both the mode and the target share are in Settings → Weakness detection, and
every stats table prints the cutoff it actually used.

## Stats

Recognition tables carry mean, median and p90 per letter, lifetime and over the
recent window. p90 is the point: a letter whose p90 is far above its median is
fine most of the time and occasionally stalls, which is a recall problem on a
few specific stickers rather than raw recognition speed — a different fix.

Clicking a letter opens its drill-down: both sets of aggregates, the change
against the previous window, a smoothed per-rep trend, a per-day trend, the
letters you actually answered instead, and a one-click drill of just that
letter.

### Pairs with no word are never timed

A pair you have not encoded has nothing to retrieve, so the drills do not clock
it: the card names itself unencoded the moment it is dealt and opens the add
form, and what gets logged is an *encounter* — zero latency, ungraded — which
is enough to keep the pair on the dictionary's to-do list. No latency figure
anywhere counts those reps.

This matters because the alternative is self-defeating. Timing them meant the
seconds spent realising you had no word became that pair's recorded latency, so
the instant you wrote one it was already flagged weak for being slow — the
newest entry in your dictionary, condemned before its first real rep.

Logs written before that was true can be cleaned out at `#/data-export` →
*Repair pair logs*, which removes reps that predate their pair's association
and leaves everything else alone.

### A drill grades both halves or neither

Rapid pairs asks for a self-report: Space for *I had it*, `S` for *I don't*.
Space used to be logged ungraded — a self-report is not a marked answer — while
`S` was logged as a miss. Grading one half made every accuracy the drill
produced a count of misses over misses, so the stat bar read 0% for a session
that went well, and a single blank could hold a pair at 0% in the dictionary
forever. Both halves are graded now, and the number they make is a recall rate:
how often the word was there.

Reps written before that can be corrected at `#/data-export` → *Regrade old
Rapid reps*. An ungraded Rapid rep on a pair that had a word can only be a
Space, so it is stamped as the hit it was; nothing is deleted and no time is
touched.

## Layout

```
src/
  cube/        Speffz lettering, cube state, scrambles, tracing engine, grading
  analytics/   pure statistics — aggregates, weakness cutoffs, benchmarks, series
  storage/     localStorage stores (3bld:v1:*), settings, logs, dictionary
  components/  shared UI: cube renderer, results table, sparkline, timer, keys
  trainers/    one folder per drill, plus the registry
  app/         hash router, home menu, settings page
```

`cube/` and `analytics/` are pure and synchronous — no React, no storage, no
DOM — which is where most of the test suite lives. UI is covered by
server-renderer smoke tests, since the project has no DOM test environment.

## Data

Everything lives under the `3bld:v1:` key namespace in `localStorage`:
settings, recognition logs, recognition sessions, pair logs, tracing logs, memo
logs, keyboard-floor logs, the pair dictionary, and the weak-pair queue. Clearing site data loses all
of it, so take a backup from `#/data-export` (or the Settings danger zone)
before you do anything drastic to the browser profile.

`recognitionSessions` is the one store the others join against. A recognition
rep is ambiguous on its own — `letter: C, correct: true` could be an A–L warm-up
on a solved cube or a single-sticker trace on a scrambled one. Every rep is
filed under the letter you had to *say*, which in scrambled + "where it belongs"
mode is the target rather than the lit position, so it looks identical to an
ordinary position rep. Each session therefore writes
one record with its setup (piece scope, letter pool, cube mode, answer mode,
weak filtering, length, and any deadline/threshold the drill uses), and every
rep carries its `sessionId`. The config is stored once rather than copied onto
all 20 000 reps; the CSV export joins it back onto every row so a spreadsheet
can filter on `cube` or `letters` directly. Reps logged before sessions were
recorded have no `sessionId`, and their setup is not recoverable.
