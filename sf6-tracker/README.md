# SF6 Ranked Lab

A web-app replacement for the ranked-grind Google Sheet. Open `index.html` in a
browser (or serve the repo and visit `/sf6-tracker/`). No build step, no
dependencies; all data stays in your browser's localStorage.

## What it does that the spreadsheet couldn't

**Everything derived is now automatic.** You enter your LP after the match and
the opponent — the app computes the LP gain/loss, your rank (full Rookie→Master
LP table), promotions/demotions, and the first-to-2 set score that the sheet's
"Series Wins / Series Losses" columns tracked by hand. Match numbers and dates
fill themselves in.

**Analytics the sheet had no way to show:**

- **Dashboard** — current LP/rank with progress to the next division, winrate,
  set winrate, streak; an LP-over-time chart with rank thresholds and session
  markers; a **matchup chart** (winrate vs 50% per opponent character — instantly
  shows e.g. the Cammy problem); winrate by opponent strength (are losses coming
  from stronger players or upsets?); per-session summary table.
- **Defense lab** — the sheet's second tab, now with outcome breakdowns:
  how each defensive option (block / parry / neutral jump / …) actually resolves,
  split by what the opponent did and corner vs midscreen.
- **Hit lab** — the sheet's third tab, now a ranked "why I get hit" list
  (a data-driven training-mode to-do list), hit-type mix, panic rate, and the
  poor-decision meter totals.

**Quality of life:**

- One-tap Win/Loss, character chips sorted by how often you face them, a
  "Rematch" button that pre-fills the opponent for game 2/3 of a set.
- Flags rows where the recorded result and LP change disagree (the original
  sheet has a few).
- Light/dark theme, phone-friendly layout for logging between games.
- Every chart has a table view; hover any mark for details.

## Your data

- **Load spreadsheet history** (first-run banner or the Data tab) imports the
  full original sheet: 164 matches, 61 defense reps, 30 hit entries — cleaned of
  the ~100 empty drag-filled rows.
- Export/import a full **JSON backup**, or export **CSVs with the original
  sheet's exact columns** (with rank and set score filled in for every row) if
  you ever want to go back to Sheets.

## Files

```
index.html   page shell
style.css    theme (light/dark) and layout
app.js       state, rank/set math, charts (hand-rolled SVG), all six tabs
seed.js      the transcribed spreadsheet history
```
