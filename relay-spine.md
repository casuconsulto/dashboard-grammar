# dashboard grammar — relay spine for Patch

draft spine, not a sent message. parent chat relays and reports
what was sent.

demo: synthetic demo tenant, run locally from the package for now
(`bun demo/seed.js ./data/store.json && STORE_PATH=./data/store.json bun src/server.js`,
then demo / demo-passcode-1234) — no public demo url yet; coordinator
to fill if/when one is deployed.

## the spine

- oz is formalizing his dashboard into a grammar: a dashboard
  is a document declaring units (banner, checklist, work-list,
  digest, rail, and friends), each wired declaratively to a
  data source. one renderer, a builder, an api, and an mcp
  surface — three transports onto the same document. oz's own
  dash migrates onto it as tenant zero, same login path as
  everyone.
- it is being built regardless. Joe is the first intended
  external consumer, which is why this reaches Patch first,
  but a no from Joe changes who uses v1, not whether it exists.
- each tenant gets their own instance: own instance and store,
  login on the shared host where the username selects the instance (username + passcode, plus passkey).
  provisioning is manual; there is no signup page.
- content is split-field encrypted by default for external
  tenants: task titles/bodies/notes are encrypted on the
  client, the host stores ciphertext and cannot decrypt it,
  metadata (counts, timestamps, state, dashboard shape) is
  plaintext and the spec names that leakage plainly. search is
  client-side. Patch would hold Joe's key by Joe's grant and
  decrypt on Joe's side; the host never holds it. there is a
  "what the host can see" panel so this is inspectable, not a
  promise.
- agents act under two token classes Joe grants: task (read/
  write tasks) and wiring (change layout/wiring). scoped,
  revocable, every use in an audit log Joe can
  read. no silent agent action.
- templates copy in and then diverge; no taxonomy imposed —
  Joe's sections are Joe's names. export/import is plain json
  and fails loud on anything unknown.
- support knowledge is shared equally (runbooks, error
  catalog, diagnostics over mcp); authority is not — only
  Joe's grants authorize action on Joe's instance. tacitus can
  help Patch get Joe's dashboard operating how Joe wants when
  oz is not around, bounded and audited.
- no sla, honestly: one person and their agent run this, it
  will sometimes be down. exit is real: export everything,
  delete the instance, confirmed in writing.

full spec: `~/workspace/specs/dashboard-grammar.md` — written
so Patch can summarize it for Joe without oz in the loop.

## the ask

would Joe want one? no clock on the answer, and the build
proceeds either way — the demo above is a synthetic tenant
with a deliberately non-oz taxonomy, so Patch and Joe can see
the shape without it being oz's life in a frame. if yes,
provisioning is manual and starts with the encryption
conversation (forgotten passcode = unrecoverable content, by
design) before the first task exists.
