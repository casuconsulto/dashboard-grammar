# dashboard grammar v1

one host, many tenants (instances). everyone logs in at the same path with
username + passcode (plus a use-passkey button). manual provisioning only —
there is no signup route. javascript/bun only, no dependencies.

canonical since 2026-12-29 (oz: "i said promote to prod"):
https://dashboard.casuconsulto.click is the grammar app surface
(`dashboard-grammar` unit, 127.0.0.1:8156 on ec2, rp =
dashboard.casuconsulto.click). oz tenant only — unencrypted, public
view on at `/view/oz`, parity doc + overlay, live provider data.
caddy path-split: `/api/dashboard/*` + `/assets/*` + exact `/view`
still go to host-router :8145 (existing dashboard api + old public
shell contract); everything else goes to the grammar. the synthetic
demo preview stays at
https://dashboard-grammar.preview.casuconsulto.click (`:8155`).
canonical rolled back to old dash 2026-12-29 (parity not signed
off), then re-flipped to prod 2026-12-30 ~02:47 cst (oz: flip
to prod, Joe/Patch start building their own, feedback wanted).
old pre-grammar dash preserved as legacy memorial/fallback at
https://dashboard.casuconsulto.click/legacy (caddy path-split to
host-router :8145, live api data; /api/dashboard/*, /assets/*,
exact /view also stay old-stack). preview also carries oz tenant
(live producer feed, hub theme, public view OFF, login-only).
Joe provisioning prepped caveats-first, stops at credential
handoff (~/workspace/dash-refresh/joe-provisioning-2026-12-30.md);
not provisioned until oz/joe complete that step.

repo: https://github.com/casuconsulto/dashboard-grammar
registry: `casu registry get dashboard-grammar` (record in
`registry/record.json`, tone canonical).
deploy manifest: deploy-budget `registry.json` entry
`dashboard-grammar`, channels [preview, service] on ec2
(preview `dashboard-grammar-preview` :8155; canonical
`dashboard-grammar` :8156, store
`/home/ubuntu/dashboard-grammar/data/store.json`, env file
`/home/ubuntu/dashboard-grammar/.env` mode 600 assembled by the
driver), deployed only through the deploy-budget driver; success =
driver token observed live at `/.deploy-token`.
casu verb: `casu dashboard-grammar health|doctor|list-components|diagnostics`
(list/diagnostics ride a wiring token from
`~/.config/dashboard-grammar/wiring-token`, never printed).
discord feed: enrolled in casu-gitlog `misc-repos.json` (#git-misc).
static fallback: `static-fallback/index.html`, same renderer + demo
data, stamped, not deployed; regenerate with
`bun scripts/static-fallback.js`.
390px audit: `bun scripts/audit-390.js` (headless chrome, login +
demo dashboard + builder + oz parity dashboard + builder +
`/view/oz`, overflow 0 asserted programmatically, glyph+text
spot-check).

mcp estate note: the mcp endpoint is in-app and per-tenant
(`POST /mcp`, token-bound to one instance) by design. it is not
registered as a casu-mcp module: casu-mcp modules are oz-estate
endpoints under oauth grants, and mounting tenant wiring/task tools
there would blur the tenant-grant boundary the spec is built on.
the casu verb above is the estate read surface instead.

## run the demo locally

```sh
cd ~/workspace/dashboard-grammar
bun demo/seed.js ./data/store.json
STORE_PATH=./data/store.json bun src/server.js
# http://localhost:8787
```

or one step: `DEMO_SEED=1 STORE_PATH=./data/store.json bun src/server.js`
(seeds only when the store is empty).

synthetic demo tenants (invented data, nothing personal; passcodes are
demo-only and printed on purpose):

- `demo` / `demo-passcode-1234` — encrypted instance, varied synthetic rows
  (tasks, projects, series, counts, records). the seed prints an agent
  private key jwk once; it is never stored.
- `oz` / `oz-demo-passcode-1234` — unencrypted instance, same code path,
  carrying the parity grammar doc (below) with synthetic data only.

## provision a real tenant (admin, manual only)

```sh
PASSCODE='...' bun src/server.js provision <username> [--unencrypted] [--public] [--agent-key]
```

`--agent-key` generates an rsa-oaep agent keypair, wraps a copy of the
instance key for the public half, and prints the private jwk once. store it
outside this host. provisioning also exists as a function:
`provisionInstance(store, {...})` in `src/store.js`.

## tests

```sh
bun test
```

`tests/auth.test.js` (slice b) drives a synthetic webauthn authenticator
(es256 + rs256, attestation none) through the real enroll/verify
endpoints: valid enroll+login, bad signature refused, wrong origin
refused, cross-tenant credential refused, challenge replay refused,
enroll challenge session-bound, revoked passkey dead; plus token expiry
(default/custom bounds, expired refused on rest + mcp with audit, rotate).

covers: wrong passcode 401, cross-tenant refused (session + token, rest +
mcp), token class filtering (rest, mcp `tools/list`, mcp `tools/call`),
audit written and tenant-readable, host store holds no plaintext task
content and no instance key, wrong-key decrypt fails, agent key unwrap,
public view default off / opt-in / never decrypts, token shown once and
hash-only at rest, revocation, demo seed both configs, passkey options
shape + honest 501.

## how tenancy works

- a session cookie is bound to exactly one instance. any request naming a
  different instance id (query, body, or mcp arguments) is refused 403.
- tokens are scoped to one instance the same way. two classes:
  - `task` — task rows only.
  - `wiring` — declarative dashboard wiring only (units, bindings,
    settings, templates, export/import). no code execution, ever.
- tenants mint/rotate/revoke tokens from a logged-in session
  (`/api/tokens`, `/api/tokens/<id>/rotate`, or the builder ui). a token
  value is shown once; the store keeps only its sha-256 hash. tokens
  cannot mint tokens or read the audit log.
- tokens expire: `expiresAt` on every new mint, tenant-chosen via
  `expiresAt` / `ttlDays` / `ttlSeconds` within bounds (future, at most
  365 days), default 90 days. an expired token is refused 401 on rest
  and mcp, and the first refusal writes a `token.expired` audit entry.
  rotate revokes the old value and issues a new one (same class/label,
  keeps the old expiry while it is still ahead unless a new one is
  given). legacy tokens minted before expiry existed have no
  `expiresAt` and work until revoked; new mints always set one.
- every mutation and login (success and failure) writes an audit entry,
  readable by the tenant at `/api/audit` and in the builder ui. audit
  detail is metadata only, never task content.
- public `/view/<instanceId>` is per-instance opt-in, default off. it
  renders metadata and counts only and never decrypts.

## encryption model (split-field)

- each encrypted instance gets a random 256-bit instance key.
- task content (`title`/`body`/`notes`) is one aes-gcm-256 blob per task,
  fresh iv. metadata (`status`, `priority`, `due`, `group`, timestamps)
  is plaintext so filtering/counts work without a key.
- the store holds wrapped key copies only: one wrapped by a
  pbkdf2-sha256 passcode-derived key (210k iterations, own salt), and
  optionally one wrapped for an agent rsa-oaep public key. the passcode
  verifier is a separate pbkdf2 output with its own salt, so the stored
  verifier cannot unwrap anything.
- on login the server unwraps the instance key into memory for the life of
  the session (12h) and decrypts for that session's reads/writes.
- task tokens never get plaintext on encrypted instances: reads return
  ciphertext + metadata, and creates/updates must send `contentCipher`
  (encrypt client-side with the agent copy of the instance key). plaintext
  content from a token is refused, because the server has no key to encrypt
  it with outside a session — and should not invent one.
- unencrypted instances (oz's config) run the identical code path with
  `encrypted: false` and content stored as plaintext fields.

## mcp

`POST /mcp`, json-rpc 2.0, bearer token. `tools/list` is filtered by token
class and `tools/call` enforces the same filter. toolset 1.1.0, 39 tools.
`initialize` returns instructions (mental map: instance/unit/component/
provider/theme, token classes, encryption boundary) +
grammarVersion/themeVersion/toolsetVersion; `describe` teaches the
caller's class in-band (index, or one tool's purpose/when/example/errors).

- wiring: `list_components`, `list_templates`, `list_units`, `add_unit`,
  `remove_unit`, `reorder_unit`, `set_binding`, `set_settings`,
  `apply_template`, `save_template`, `export_dashboard`,
  `import_dashboard`, `list_overlay`, `add_overlay_component`,
  `remove_overlay_component`, `list_providers`, `describe_provider`,
  `list_revisions`, `rollback`, `get_theme`, `set_theme`,
  `list_theme_tokens`, `define_token_type`, `set_token`, `remove_token`,
  `set_component_binding`, `export_theme`, `import_theme`,
  `preview_theme`.
- task: `task_create`, `task_list`, `task_update`, `task_filter`
  (ciphertext + metadata on encrypted instances).
- either: `describe`, `docs_search`, `docs_read` (reads
  `~/workspace/casu/kb/dashboard-grammar-support.md` when present, else a
  built-in minimal), `diagnostics` (own instance only), `list_audit`
  (own instance, paged), `support_propose`.

mutating wiring tools accept `dryRun: true` (validate + diff + warnings +
resulting revision/hash + preview fragment, applies nothing); applied
mutations bump the doc revision (monotonic + content hash over
doc+overlay, retention 50, `rollback` restores as a new revision, never
tasks/tokens/keys) and return revision/hash/diff/warnings. errors are
structured `{code, message, path?, hint, docsRef?}` with support-store
catalog codes. every `tools/call` (success, refusal, dry-run marked)
appends an `mcp.call` audit entry with args summarized as ids/paths only.
catalogue tools are enriched: components carry purpose/dataShape/
settingsSchema/example binding, templates purpose + unit summary, units
component/pane/binding/provider state.

demo trial readiness (host demo tenant only, unit stopped):
`STORE_PATH=data/store.json bun src/server.js demo-trial [--ttl-days 3]
[--reset-only]` resets demo to a blank doc (synthetic only, public view
off), revokes prior trial tokens, and mints expiring trial wiring+task
tokens printed once. refuses every username except `demo`.

bindings are declarative source-name strings (`tasks:needs-you`,
`counts:open`, `series:week`, `catalog:projects`, `record:focus`,
`notes:digest`); the server resolves them against the instance's task rows,
shaped to each component's declared data shape, for `renderDashboard`.

## overlay components (per instance, persisted)

a tenant may define overlay components in its own namespace
(`<username>:<name>`), persisted on the instance in declarative form
only: `{id, purpose, when, how, shadow, dataShape, settings,
delegate}` where delegate names a global registry component whose
render is reused. no tenant code, ever; an overlay id cannot shadow
a global, cannot live in another tenant's namespace, and its
dataShape must match its delegate. the server passes the instance
overlay through render, validation, builder catalogue, templates,
export/import (all-or-nothing), and mcp. wiring tokens add/remove
overlay components (`add_overlay_component` /
`remove_overlay_component`, rest `/api/overlay`); removal is refused
while units use the component. the seeded oz tenant carries
`oz:counter-hero` + `oz:multi-axis-series` and renders its parity
doc server-side through the grammar.

## builder ui

`GET /` is the login page when logged out and the clean dashboard
(units + dispatch forms) when logged in. `GET /builder` is the
session-gated builder: catalogue add, unit binding/settings edit,
reorder up/down,
remove, template apply/save, export/import, public-view toggle, task
add/list/mark-done, token mint/revoke, audit view. mobile-first (390px),
status/priority/encryption shown as glyph + text, never color alone,
lowercase copy except proper nouns, `autocomplete="username"` /
`autocomplete="current-password"` on login and never `autocomplete="off"`
anywhere.

## auth: passcode + passkey

passcode is bootstrap and fallback: manual provisioning sets it, first
login uses it, and it stays valid after passkey enrollment. passkey
enrollment is session-only (builder ui, "enroll passkey on this
device"), never anonymous and never by token.

- per-host rp: the property host is the rp id (`PASSKEY_RP_ID` may name
  a registrable suffix of the request host; `PASSKEY_ORIGIN` pins the
  expected origin, default the request's own). origin allowlist is
  exactly that own origin.
- residentKey required, transports internal+hybrid, user verification
  required, attestation `none` (the only format accepted), es256 and
  rs256 credentials.
- endpoints: `POST /api/passkey/enroll/options` + `POST
  /api/passkey/enroll` (session), `POST /api/passkey/options` +
  `POST /api/passkey/verify` (login; username optional — omit it for
  the discoverable-credential flow), `GET /api/passkeys`,
  `DELETE /api/passkeys/<id>` (session).
- challenges are random, 5-minute, single-use (consumed pass or fail),
  bound to the tenant and, for enrollment, to the issuing session.
  credentials are stored per tenant instance, public material only; a
  credential enrolled to one tenant cannot log in as, or be enrolled
  under, another. assertion signatures, rp id hash, origin, uv flag
  and sign-count monotonicity are all verified server-side.
- enroll/login/revoke and their failures are audited
  (`passkey.enroll`, `login.passkey.success`, `login.passkey.failed`,
  `passkey.revoke`).
- honest limit: a passkey session authenticates but does not unwrap
  the instance key (no prf extension yet), so on encrypted instances
  content stays ciphertext (`keyLocked: true` in the verify response)
  until a passcode login unlocks it.
- owed device check: oz enrolls a passkey on his phone and signs in
  with it. synthetic-authenticator tests prove the ceremony math and
  binding rules; they do not prove that device, and nothing here
  claims they do.

## oz dash parity (slice a)

the host dashboard's information sections, migrated onto grammar
units. parity means the same sections rendered through the grammar,
not a pixel clone. the oz tenant doc (`ozParityDoc()` in
`demo/seed.js`) is built through the same builder operations and
document format as any tenant — instantiate, `addUnit` per section,
`setSettings`, validate against global registry + tenant overlay —
and seeded with synthetic-but-section-shaped data only
(`ozParityData()`). no real tenant values, labels, or taxonomy are
committed; real data arrives through the declared source bindings
(`PARITY_BINDINGS` in `demo/seed.js`: binding → shape, fields, real
source). those bindings are declarations, not live wiring (below).

| host section (source render fn) | grammar form | binding |
|---|---|---|
| header, banner, filter pills, search (`renderBanner`, `renderPills`) | shell chrome: banner counts + per-status pills (glyph + label + count) derived from unit data, search input | — |
| streak hero (`renderSoberHero`) | overlay `oz:counter-hero` over global `counter-hero` (record) | `counter:streak` |
| check-in chart (`renderCadpems`) | overlay `oz:multi-axis-series` over global `multi-axis-series` (list-of-records; axes declared in settings) | `checkins:axes` |
| needs you / still on the board (`renderGroups`) | `grouped-list` ×2 (group headings + counts, status/priority glyph + text) | `groups:needs-you`, `groups:still-on-board` |
| today at a glance (`renderBasics`) | `chip-row` | `basics:today` |
| rail: for you / shared (`renderRail`) | `digest-list` flat | `modules:for-you`, `shared:with-you` |
| rail: coming up (`renderRail`) | `upcoming` | `agenda:coming-up` |
| today's travel (`renderTravel`) | `upcoming` with legs; unverified legs say so in words | `travel:today` |
| projects in motion (`renderProjects`) | `work-list` (status/priority/tag/date, stall line) | `projects:in-motion` |
| repos (`renderRepos`) | `digest-list` flat, linked titles, commit meta | `repos:all` |
| daily digest (`renderDigest`) | `record-card` edition + `digest-list` stories (rank/url/meta, grouped by source) + `digest-list` projects + `chip-row` archive | `digest:edition`, `digest:stories`, `digest:projects`, `digest:archive` |

overlay components live in the tenant's own namespace (`oz:`),
merge at render via `mergeOverlay`, cannot shadow a global id, and
delegate to the generalized global renders — tenant taxonomy
(labels, axis keys/glyphs/polarity, scale) is declared in unit
settings and binding data, not code. status and axes are never
color alone: glyph + label everywhere, axes also told apart by
dash pattern, missing scores are gaps, never zero. a
taxonomy-free version of the same section shapes ships as
`templates/sections.json` (global units only).

honest gaps, not parity claims:

- live data wiring is built (providers, below): parity bindings
  resolve through the dashboard-feed providers against the existing
  dashboard api producer-feed. synthetic data remains in tests/demo.
- interactions with no v1 grammar form: item detail sheet, status
  filter behavior (pills are counts in shell chrome),
  collapse/show-more, digest edition navigation, chart chip
  solo/marker toggle. dispatch-to-agent is built (authed group
  items carry task id + instruction form, session-gated proxy,
  status poll, audited; no check-off — canonical has none). search
  filters rows client-side from data-search attributes. crossword
  and affect (authed-only) are units on the canonical doc.
- chart fidelity: the multi-axis chart spaces check-ins by entry
  order, not actual timestamp, and does not break lines on long
  time gaps; latest chips, averages/highest, and recent entries
  carry the numbers.
- canonical flip done 2026-12-29 (above). preview carries demo + oz signoff tenant (live data login-only,
  `/view/oz` 404 on preview); `/view/demo` and `/view/joe` 404
  on canonical.

tests: `bun test tests/parity.test.js` — doc construction via
builder ops, overlay required + shadow refusal, binding coverage,
every section rendering synthetic content, shell pills, gap-not-
zero, no private taxonomy in the parity surface, sections
template, seed provisioning.

## providers (minimal, built 2026-12-29)

`src/providers.js`: content types are versioned schemas (the 15
parity bindings + `affect:readout` authed-only + `crossword:today`);
providers declare `{id, produces, paramsSchema, authClass, scope
public|authed|tenant-private, ttlMs, failure
stale-marked|empty-words|fail-loud, provenance}`. per-tenant
instance state lives in the store: `{state
unconfigured→needs-credentials→ready→degraded|revoked,
credentialRef {kind, ref} only, config (non-secret), consentScope,
health, cacheWatermark}` — never usernames/passwords/raw secrets in
doc, registry, or state. built providers: `local-tasks`
(tenant-private), `dashboard-feed-public`, `dashboard-feed-authed`
(server-env bearer refs to the existing dashboard api
`GET /api/dashboard/producer-feed?scope=public|authed`).
binding validation (add_unit/set_binding/import) fails loud naming
provider + state when not ready; degraded renders stale-marked.
resolution is async at the dataByBinding seam with per-binding ttl
cache + last-good stale-marked words, never silent empty. public
view resolves public-scope providers only — the authed provider is
not fetched at all — and emitted records are allowlist-mapped +
scrubbed (`_`-prefixed, `dispatch_*`, `request`,
token/passcode/secret/hash dropped). builder lists providers +
state; setup is session-only credential-ref ingestion
(server-env ready when the env ref is present; oauth/vault/passkey
ceremonies are honest stubs recorded as needs-credentials). the
general provider registry (more sources, ceremonies) is the next
slice.

## canonical auth (no lockout)

oz's existing dashboard passcode logs in here through the auth
bridge: when the local verifier fails, the server verifies against
the existing api `POST /api/dashboard/auth` via loopback host-router
(same rate limit). a local bootstrap verifier also exists
(generated, held out of band). builder account section:
change-passcode (sets the local verifier) + auth-bridge toggle —
change the passcode, then the bridge can be turned off. passkey
enrollment from the builder binds to the canonical rp. behind
caddy, forwarded proto/host drive Secure cookies and https og urls.

## visual style: themes (2026-12-29)

style is part of the grammar doc: `shell.theme` is a built-in name
(`default`, `hub`) or an inline versioned theme definition
(tokens, tenant-namespaced custom tokens + custom token types,
typography, component bindings, layout rail/wide units, chrome
pet/selector). base tokens are defaults, not a cage; unknown
token/type fails loud unless a declared fallback exists, and
fallback use always warns. values are validated per type — no
arbitrary css/js from tenant definitions. export/import carries
the definition. full contract: `~/workspace/specs/dashboard-grammar.md`
(visual style section).

hub is a built-in definition instance: hub tokens, gohu, halftone
ground, 1240 wrap + 270 rail, banner attn/calm with squared
filter pills + toggle search, streak hero, battery readout cells
+ chart, icon squares, cyan unit titles, counts right. the casu
catalogue css/boot snippet in `src/theme-catalogue.css` /
`src/theme-boot.html` are generated verbatim from the pre-grammar
canonical dashboard (`bun scripts/extract-theme-catalogue.js`);
the pet (`src/pet.js`) is vendored byte-identical from the themes
repo and served at `/pet.js`. selector mounts on the authed
dashboard only; public view has the pet, no selector; login,
templates, and demo stay default.

builder theme editor: token controls generated from the
definition (custom tokens included), add/remove custom tokens,
declare custom token types, typography, component bindings,
live preview, save/apply, export/import json. wiring api:
`GET /api/theme`, `PUT /api/theme`, `POST /api/theme/preview`.
mcp theme tools shipped 2026-12-29 (toolset 1.1.0): `get_theme`,
`set_theme`, `list_theme_tokens`, `define_token_type`, `set_token`,
`remove_token`, `set_component_binding`, `export_theme`,
`import_theme`, `preview_theme` — same validation/warnings as the
editor, dry-run supported, custom tokens/types tenant-namespaced.

apply prod style to the live oz tenant (provisioning no-ops on an
existing store): stop the unit first so the running server cannot
overwrite the store, back the store up, then
`STORE_PATH=data/store.json bun src/server.js apply-oz-prod-style`,
start the unit. idempotent; audits `theme.apply_prod_style`.
style-only rollback: `bun src/server.js set-theme oz default`
(unit stopped) or set default in the builder editor — content is
untouched either way.

visual evidence: `audit-visual/before-*.png` (original +
pre-style grammar), `audit-visual/after-*.png` (hub parity,
dashboard/builder/theme editor, 1280 + 390, overflow 0).
regenerate synthetic shots with `bun scripts/audit-visual.js`.

## rollback (canonical flip)

flip backup: `/etc/caddy/Caddyfile.bak-2026-12-29-0705-pre-grammar-flip`
on ec2. rollback is exactly:

```sh
ssh -i ~/.ssh/bouncer-aws.pem ubuntu@54.204.96.124
sudo cp -a /etc/caddy/Caddyfile.bak-2026-12-29-0705-pre-grammar-flip /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
curl -sI https://dashboard.casuconsulto.click/ | grep -i x-served-from  # expect: prod
```

no hsts was added anywhere (rollback asymmetry avoided). the
grammar unit/store stay in place, unreachable, for re-flip.

## honest limits

- this is encryption at rest against the stored material, not against a
  live compromised server: while a tenant is logged in, the unwrapped
  instance key and decrypted content exist in server memory, and a hostile
  or compelled host operator with memory access could read them. the
  guarantee proven by tests is narrower: the store file alone (ciphertext
  + wrapped blobs + verifier) cannot decrypt content.
- metadata is plaintext by design: status/priority/due/group/timestamps,
  task counts, grammar docs (unit titles, bindings, settings), usernames,
  and audit entries are visible to the host. do not put secrets in unit
  titles or group names on an encrypted instance.
- passcode strength is the whole ballgame for the passphrase-wrapped copy:
  pbkdf2 at 210k iterations slows guessing, it does not stop a weak
  passcode. there is no passcode reset flow; losing the passcode and the
  agent private key means losing the content.
- sessions and login-failure counters are in-memory: a server restart logs
  everyone out (arguably a feature) and resets rate limiting. the store is
  a single json file, written atomically (tmp + fsync + rename + dir
  fsync, mode 600) with throttled backup rotation beside it
  (`data/backups/store.json.<stamp>.bak`, keep 5). restore: stop the
  unit, copy a backup over `data/store.json`, start the unit.
  concurrent writers will still clobber — fine for v1 scale.
- token values are bearer credentials: anyone holding one acts as that
  class on that instance until revoked or expired.
- passkey login works against the synthetic authenticator in tests; the
  real-device enrollment check on oz's phone is still owed (see auth
  section), and a passkey session does not unlock encrypted content
  until prf unwrapping exists.
- canonical deployed 2026-12-29 via the deploy-budget driver
  (service channel, token observed live post-flip); preview demo
  remains synthetic-only. oz's phone passkey enrollment on the
  canonical rp is still owed (device check), and a passkey session
  stays `keyLocked` on encrypted instances until prf unwrapping
  exists. general provider ceremonies (oauth/vault) are stubs.
