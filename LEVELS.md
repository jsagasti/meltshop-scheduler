# Meltshop Scheduler — level design

Every level is one 12-hour shift (06:00 → 18:00) on a horizontal Gantt that scrolls left.
The NOW line sits near the left (10 % past by default, draggable); the plan is to its right.
A heat is one unit of three linked pieces, EAF → LF → CC. Drop it on any row and the other
two stages place themselves; the three pieces slide left until they hit something, Tetris style.

The score is dollars: margin per cast heat minus everything you spend (repairs, tundish and
mold changes, start-ups after a broken sequence, temperature lost while steel waits).

## Rules shared by all levels

- **LF is derived.** It starts when the ladle arrives (EAF end + transfer) and lasts until the
  caster is ready (CC start − transfer), never shorter than its minimum (35 min rebar, 50 min
  SBQ). Beyond 45 extra minutes the ladle leaves the LF and waits, losing temperature.
- **Move pieces independently.** Drag the EAF or CC piece alone, the LF to move the whole heat,
  or drop a piece on another unit of the same type.
- **Stretch pieces.** Pull the right edge of an EAF to hold steel (no limit, $150/min temperature
  loss, drawn as orange hatching) or of a caster piece to cast slower (up to +20 %).
- **Back to back casting.** Any gap between caster pieces breaks the sequence: the next heat gets a
  25-minute start-up prefix and costs $15,000. The game first tries to close a gap by slowing the
  previous heats down (within the +20 %), and shows the slowed part darker.
- **Refractory health** (EAF row title, 0–100 %). Each heat wears 30 %. A repair (10 min, $8,000)
  restores 100 %; it is a tool card you drag onto an EAF row, over free time or over the plan
  (it inserts itself and pushes the rest). A heat that would run the furnace below the wear of
  the next heat is outlined red; if it starts anyway, a forced 2-hour repair ($40,000) is inserted.
- **Tundish health** (caster row title). Each heat wears 20 %. A tundish change (30 min, $5,000)
  works the same way; worn out = 40-minute forced change, $12,000, sequence broken.
- **Temperature loss** is charged per minute of steel waiting: EAF held past its nominal time
  (LF busy or player stretch) and ladles waiting at the caster with the LF already finished.

## Levels

| Level | Name | Plant | Speed | New in this level | Target |
|---|---|---|---|---|---|
| 1 | One line | 1 EAF, 1 LF, 1 CC · 130 mm rebar | ×1.0 | Back-to-back casting, refractory and tundish health | 9 heats |
| 2 | Two furnaces | 2 EAF, 1 LF, 1 CC | ×1.15 | Caster becomes the bottleneck; ±5 % duration variation | 9 heats |
| 3 | Two casters | 2 EAF, 2 LF, 2 CC · 130/150 mm | ×1.3 | Mold changes (45 min, $6,000); sudden breakdowns; LF 2 maintenance window | 12 heats |
| 4 | Grades | 2 EAF, 2 LF, 2 CC · 130/150/160 mm · rebar + SBQ | ×1.45 | SBQ needs 50 min LF and casts 15 % slower; family switch needs a tundish change; ±10 % | 11 heats |
| 5 | Three casters | 3 EAF, 2 LF, 3 CC · 100/130/150/160 mm | ×1.6 | Three casters, four sizes, three breakdowns, CC 2 maintenance | 13 heats |
| 6 | Full meltshop | 3 EAF, 3 LF, 3 CC | ×1.75 | ±15 % variation, four breakdowns, two maintenance windows | 15 heats |

Speed is game minutes per real second. Targets were calibrated with the playability harness:
roughly 90 % of what the scripted "smart" bot casts and above what the "naive" bot casts, so a
player who plans tools and groups heats by billet size can meet them.

- **Breakdowns (level 3+)** are drawn from a seeded generator: a unit fails after its current
  piece and stays down 30–90 min. A caster breakdown breaks the sequence.
- **Planned maintenance** windows are visible from the start as grey dashed blocks.
- **Mold changes** are derived from the caster sequence: a heat with another billet size gets a
  mold-change block in front of it (which includes the start-up). Group heats by size per caster.
- **Grade families**: switching between rebar and SBQ in a sequence inserts a tundish change.

## Harnesses

- `npm test` — playability. Runs a naive and a smart bot through every level with several seeds
  and scores 0–100: feasibility (smart bot vs target), challenge (naive bot should not reach the
  target), pacing (required actions per real minute, ideal 1.5–8), fairness (avoidable forced stops
  and start-ups) and economy ($ per heat). `--calibrate` prints suggested targets.
  Report: `test/playability-report.json`.
- `npm run test:layout` — layout. Opens every level with Playwright on two phone, two tablet
  and two desktop viewports, plays a bit with the bot, and checks: no horizontal scroll, board
  visible on load and fitting the viewport, pieces at least 40 px wide, rows and pause button
  touch-sized, queue cards and tools visible, queue placement (below the board for ≤ 5 rows,
  beside it otherwise) and no page errors. Screenshots in `test/shots/`, report in
  `test/layout-report.json`.

## Architecture

- `model.js` — the meltshop model: `PARAMS` (every tunable number, with defaults, ranges and
  help), `LEVELS`, heats, blocks, placement with slide-left, moves and stretches, derived caster
  blocks, constraint resolution, execution tick by tick, dollars, events, and the two bots.
  No DOM: loads in the browser (`window.Meltshop`) or Node (`require`).
- `game.js` — the UI: canvas, drag and drop, HUD, overlays, `window.game` debug API.
- `index.html` — markup and styles. `config.html` — parameter page generated from `PARAMS`,
  saved in `localStorage`, shareable as `index.html?cfg=…`. `?level=N` picks a level.

## Ideas kept for later

- Show the original plan ghosted behind what actually happened in the past.
- Orders with due times and a two-player race mode.
