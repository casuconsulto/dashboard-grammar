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

## parity rebuild after rollback (2026-12-29 ~02:23 cst, preview only)

canonical rolled back to old dash first (caddy pre-grammar backup
restored, `/` + `/view` 200 x-served-from prod, old title). grammar
preview only; no prod flip without oz eyeball signoff.

fixed in this pass, evidence: `bun test` 111 pass; audit-themes
24 catalogue themes clicked desktop overflow 0, builder element
overflow 0 at 1280/1080/390; audit-visual overflow 0 at 1280+390,
entry dispatch inside, theme editor live preview.

- section order: sober hero, battery, banner, pills row, search row,
  needs-you, still-on-board, glance main; rail for-you/coming/shared/
  pause; wide travel/projects/repos/digest/affect. banner after
  streak+checkins via theme layout bannerAfterUnits.
- banner copy original (needs attention + headlines + review button,
  calm copy), fixed pills all/needs/in-progress/watching/waiting,
  search placeholder original, close keeps query, empty state + reset.
- builder clean separate surface: account/passkey top with exact
  "enroll passkey on this device" + enrolled state, nav, preview
  collapsed distinct, no content wall, responsive no overflow.
- customize sheet restored (layout comfortable/compact, section
  switches, preview/revert/apply/reset, muse-dash-prefs) + builder link.
- crossword interactive (preview, play sheet, inputs, check/clear,
  muse-dash-crossword storage, solution not printed).
- digest edition navigation (older/newer, archive chips jump,
  key detail/discussion links, notes, show-more).
- battery week-strip, still-open, day cards (pems/process/problems/
  context), latest readout, chart per-axis colours (css override
  removed), dots/value labels/swatches, solo display-none + all.
- grouped board variant (subgroups not cards), group collapse heads,
  status/priority/dispatch pills, summary clamp, group note/tone split.
- public readonly theme selector restored, no customize public.
- entry sheet priority high/low only, dispatch state/job/time line,
  dispatch polling 15s, projects clickable with dispatch.
- provider pass-through: crossword arrays, digest editions/archive
  counts, battery pems/process/problems/context/range/missed/legacy
  score shapes, group note/tone, project taskId.

known remaining: theme cookie persistence is domain-scoped
(.casuconsulto.click) so localhost audit reload shows hub; verify on
preview host. oz device passkey enrollment owed. preview external
host 404 through vm egress proxy at rollback check — verify live.

## oz signoff tenant on preview (2026-12-29 ~02:40 cst)

preview demo-only blocked signoff (cannot verify parity against
synthetic). oz tenant provisioned on preview host: live producer
feed authed scope, hub theme, parity layout, public view OFF
(`/view/oz` 404), username oz, existing passcode via auth bridge
+ bootstrap verifier. counts matched canonical aggregates
(items 20, projects 17, repos 45, cadpems 64, agenda 5+8,
travel 3). canonical stays old dash, no flip without signoff.

## mobile defects batch (2026-12-29 13:23 cst, oz iphone)

- dailies entries restored: blog:dailies content type + blog-api
  provider (public blog api kind=daily, auth none), digest-list
  unit after daily tech digest, migration inserts into existing oz
  tenant. live preview: latest daily title present.
- topbar mobile: buttons wrap two rows, labels full, no ellipsis
  clipping (was flex 1 1 0 single row cramped).
- battery values: readout media query specificity fixed
  (.dg-chip-row.dg-readout 2col <=700px; base 4col was winning),
  labels full craving/anxiety/depression/discontent/satisfaction/
  comfort/inspiration/contentment, no CRA/ANX truncation.
- pet mobile: chase/scroll off + fixed-position pin reset <=640px,
  pet stays header, no overlap hero/battery cards.
- no-scores: all-null process-only records excluded from day cards
  + week strip, retained in check-in count/chart gaps. live
  preview no-scores count 0.
- evidence: audit-visual/mobile-fix-side-by-side-{390,1280}.png
  (before-view original vs after-dashboard), audit-visual overflow
  0 1280+390, audit-390 clean, bun test 112 pass. commit 5fda01f
  pushed, preview deployed driver --channel preview --force-target,
  canonical old dash untouched (X-Served-From: prod). no parity
  claim; oz mobile eyeball is gate.
