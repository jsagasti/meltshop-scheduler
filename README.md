# Meltshop Scheduler — proof of concept

A browser scheduler for a steel meltshop. Heats from an order book are dragged onto a Gantt chart with
rows for scrap bucket preparation, electric arc furnaces (EAF), ladle furnaces (LF) and continuous casters
(CC). A simulated clock runs the plan so you can see what happens: cold starts, ladles waiting,
refractory and tundish wear, mold changes and breakdowns.

Live: https://jsagasti.github.io/meltshop-scheduler/

Plain HTML, canvas and JavaScript. No build step and no server: open `index.html`.

## Pages

| Page | What it is |
|---|---|
| `index.html` | The scheduler: Gantt board, heat queue, planned stops, KPIs, simulated clock |
| `config.html` | Configuration in six tabs: Plant, Grades & molds, Casting rates, Times & rules, Order book, Simulation |

The configuration is saved in the browser (`localStorage`). It can also be exported or imported as a JSON
file, or shared as a link (`index.html?cfg=…`). A link wins over what the browser has saved.

## Scheduling rules

- **A heat** is three linked stages, EAF → LF → CC, plus its scrap buckets. Drop it on any EAF, LF or caster
  row and the other stages place themselves; the heat slides left until it hits something.
- **Scrap buckets.** Each heat needs N buckets (default on Times & rules, per order on the Order book, per heat
  with − / + on its card). Bucket 1 must be ready when the EAF starts, bucket k at EAF start + (k−1) × the
  time between charges. Buckets are prepared on the scrap lines as late as possible, but no earlier than the
  configured lead time. If no line can make it, the EAF waits. Every bucket above or below the default
  adds or removes EAF time.
- **EAF.** Tap-to-tap from Times & rules. Drag the right edge to hold steel (orange hatching). Refractory
  health drops 100/N % per heat; plan a repair before it runs out or a forced repair is inserted.
- **EAF cold start.** Normally the furnace keeps a hot heel. After a furnace drain, a forced repair, or more
  than the configured idle time (stops included), the furnace is empty. Its next heat then gets extra
  melting time plus extra scrap buckets, each bucket also adding its EAF time. The prefix of that EAF
  piece is drawn as COLD START. At the start of the horizon the furnaces are assumed to hold a heel.
- **LF** lasts from when the ladle arrives until the caster is ready. It is never shorter than the grade's
  LF minimum and holds at most the configured extra time; after that the ladle waits at the caster.
- **Casting time** = ladle size ÷ casting rate (t/h). The rate is set per mold, grade and billet length; an
  empty cell uses the mold's base rate. A caster piece can be slowed down (up to the configured %) to keep
  heats back to back.
- **Casters** only take heats whose mold they have installed. A different mold inserts a mold change. A gap
  larger than the tolerance, a mold change, a caster drain, a breakdown, maintenance or the first heat on
  a caster means a **cold start** (time per mold) with a new tundish. Switching grade group inside a sequence
  inserts a flying tundish change. Tundish health drops 100/N % per heat.
- **Planned stops** are cards you drag onto the board: refractory repair (EAF), furnace drain (EAF, leaves it
  empty), tundish change (caster) and caster drain (ends the sequence on purpose). Dropped over the plan, they insert themselves and
  push the rest of the row.
- **Disruptions** (Simulation tab): random variation of process times, random breakdowns, and planned
  maintenance windows per line.

## KPIs

Heats and tons cast, cast rate (t/h), caster utilization (casting time ÷ elapsed time, cold starts
excluded), cold starts (caster and EAF) and broken sequences, and minutes of steel waiting (EAF hold + ladle wait).

## Files

- `model.js`: configuration schema (`FIELDS`, `sanitize`, `validate`), planning rules and simulation. It has no
  DOM, so it runs in Node too.
- `app.js`: canvas Gantt, drag and drop, KPIs. Exposes `window.sched` for debugging (`sched.autoFill(120)`,
  `sched.kpis()`, `sched.heats()`, …).
- `config.html`: the configuration pages.
- `test/model.js` (`npm test`): runs five plant setups through a full horizon with the auto-fill helper and checks
  the rules. Nothing overlaps on a line, stages keep their order and transfers, casters have the mold, buckets
  are ready on time, first heats get a cold start, and an EAF heat after an empty furnace starts cold. It also runs minute by minute with variation and
  breakdowns, and checks the configuration's sanitizing and link round-trip.
- `test/layout.js` (`npm run test:layout`, needs Playwright): opens a small, the default and a large plant, and
  every configuration page, on six phone/tablet/desktop viewports. It checks layout, saves screenshots in
  `test/shots/` and scores 0–100.
