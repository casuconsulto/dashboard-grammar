# parity audit — old dash vs grammar prod (2026-12-29)

oz request: review old version and current version, get everything up
to parity. baseline: `~/workspace/ts-spaces/your-muse-dash/index.html`
+ live old stack (`/view`, `/api/dashboard/*`). current: grammar app
on canonical host. evidence: `audit-visual/after-*.png` (synthetic
seed, same renderer/theme; live proof curl + markers after deploy),
`bun test`, `casu dashboard-grammar doctor`.

| area | old | current | state |
|---|---|---|---|
| content/data | groups needs-you/board, streak, battery, basics, for-you, agenda, shared, travel, projects, repos, digest edition/stories/projects/archive | same units via provider bindings, live feed | parity |
| visual style | hub theme, halftone, gohu, hard shadows, chroma heading | shell.theme hub, tokens ported | parity |
| pet | compact square glyph cloud, caption, theme-reactive | canvas now 264x264 square (was unsized 300x150 default squeezed into square css = tall glyph column + offset cat); caption, public yes | fixed dec 29 |
| theme selector | catalogue selector, persist-on-select, authed | same, authed only; public pet no selector | parity |
| theme editor | customize sheet (appearance) | builder theme editor: tokens/custom tokens/types, live preview, export/import; customize button -> builder | parity, different surface |
| entry detail | click row -> sheet: summary, status/priority/date, details, source, copy request | click entry title -> sheet with same fields | fixed dec 29 |
| dispatch | inside entry sheet: suggestion, textarea, confirm send, status/report, poll | inside entry sheet: suggestion prefilled, confirm step, status button, report in sheet; no bottom form wall (visible dispatch forms = 0 until entry opened) | fixed dec 29 |
| public view | read-only, no dispatch/request/actions, scrubbed | /view old contract + /view/oz grammar public; no entry buttons (taskId authed-only), no dispatch forms, affect never fetched public | parity |
| search/filter | search toggle, status pills | same client behaviour | parity |
| section collapse | collapse heads | unit collapse buttons | fixed dec 29 |
| expand lists | expand more per group/list | expand-rows buttons, extra rows hidden until opened | fixed dec 29 |
| battery chart | split graph, time-linear, per-axis colour lines, emoji markers, chip solo, markers toggle, break >36h | time-linear x, per-axis colour + dash, emoji markers, chip solo, markers toggle; lines connect per-axis scored points across partial entries (neg-noon / pos-later split), break >36h between scored points | fixed dec 29 |
| battery recent rows | last day cards incl. "no scores" empty records | recent = latest scored entries only; empty process records (all-null scores, e.g. 2026-12-27 13:50/13:51 x2, 2026-12-28 23:08) excluded from recent list, still counted in check-ins total | fixed dec 29, deliberate delta from old |
| auth | passcode, passkey enroll | username+passcode (existing passcode via bridge), passkey enroll canonical rp, builder split | parity; oz device enroll owed |
| responsive | 390 fit, pet 104px | audit 1280+390 overflow 0, pet min(104px,28vw) | parity |
| builder | customize/settings sheets | /builder units/templates/tokens/theme editor/audit | parity-plus |
| crossword | interactive 4x4 sheet, check/clear, localStorage | record-card fields only (grid/clues text) | delta: not interactive |
| digest archive | archive nav per edition | archive chips (counts), no edition navigation | delta |
| week strip / day cards | battery week strip, expandable day cards with pems/process/problems | readout + chart + recent scored rows; no week strip/day-card expansion | delta |
| chip solo / markers | yes | yes (dec 29) | parity |
| refresh | refresh button | refresh link topbar | parity |

remaining deltas are named above; none blocked on external access —
crossword interactivity, digest archive navigation, and battery
week-strip/day-cards are next-slice candidates, not parity claims.
