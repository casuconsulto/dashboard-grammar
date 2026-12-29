# dashboard grammar — relay spine for Patch

draft spine, not a sent message. parent chat relays and reports
what was sent. demo credential travels only in the parent relay
package, never in this file, the spec, or the repo.

demo: https://dashboard-grammar.preview.casuconsulto.click
synthetic demo tenant only (username `demo`; passcode in the relay
package). public view off. canonical dashboard untouched.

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
  expiring, revocable, every use in an audit log Joe can
  read. no silent agent action. tacitus maintaining the demo
  over mcp under a wiring token is already proven end to end:
  add/reorder/remove a unit, export/import roundtrip,
  diagnostics, doc restored.
- templates copy in and then diverge; no taxonomy imposed —
  Joe's sections are Joe's names. tenant overlay components
  are declarative, namespaced, never code. export/import is
  plain json (doc plus overlay) and fails loud on anything
  unknown.
- support knowledge is shared equally (runbooks, error
  catalog, diagnostics over mcp, from the shared support
  store); authority is not — only Joe's grants authorize
  action on Joe's instance. tacitus can help Patch get Joe's
  dashboard operating how Joe wants when oz is not around,
  bounded and audited. support latitude, the shared support
  store, mcp maintenance, and the split-field encryption
  mechanism are all named in the spec, not implied.
- no sla, honestly: one person and their agent run this, it
  will sometimes be down. exit is real: export everything,
  delete the instance, confirmed in writing.
- honest gaps: live data producers for oz's parity sections
  are binding declarations, not wired feeds yet; oz's phone
  passkey enrollment is still owed; a passkey session does
  not unlock encrypted content until prf unwrapping exists
  (`keyLocked`); canonical flip/promotion is oz's call and
  has not happened.

full spec: `~/workspace/specs/dashboard-grammar.md` — written
so Patch can summarize it for Joe without oz in the loop.
repo: https://github.com/casuconsulto/dashboard-grammar

## the ask

would Joe want one? no clock on the answer, and the build
proceeds either way — the demo above is a synthetic tenant
with a deliberately non-oz taxonomy, so Patch and Joe can see
the shape without it being oz's life in a frame. if yes,
provisioning is manual and starts with the encryption
conversation (forgotten passcode = unrecoverable content, by
design) before the first task exists.
