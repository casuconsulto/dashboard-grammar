# dashboard grammar v1

one host, many tenants (instances). everyone logs in at the same path with
username + passcode (plus a use-passkey button). manual provisioning only —
there is no signup route. javascript/bun only, no dependencies.

slice c (this readme's subject): `src/server.js`, `src/store.js`,
`src/crypto.js`, `src/mcp.js`, `demo/seed.js`, `tests/server.test.js`.
grammar core is slice a/b: `src/grammar.js`, `src/registry.js`,
`src/render.js`, `templates/*.json` — imported, not duplicated. the server
calls `validateGrammarDoc`, `instantiateTemplate`, `exportDoc`, `importDoc`,
the pure unit ops (`addUnit`/`removeUnit`/`reorderUnit`/`setBinding`/
`setSettings`), `componentDocs`, and `renderDashboard(doc, dataByBinding)`.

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
  generic section-shaped placeholder structure only.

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
bun test tests/server.test.js
```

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
- tenants mint/revoke tokens from a logged-in session (`/api/tokens` or the
  builder ui). a token value is shown once; the store keeps only its
  sha-256 hash. tokens cannot mint tokens or read the audit log.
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
class and `tools/call` enforces the same filter.

- wiring: `list_components`, `list_templates`, `list_units`, `add_unit`,
  `remove_unit`, `reorder_unit`, `set_binding`, `set_settings`,
  `apply_template`, `save_template`, `export_dashboard`,
  `import_dashboard`.
- task: `task_create`, `task_list`, `task_update`, `task_filter`
  (ciphertext + metadata on encrypted instances).
- either: `docs_search`, `docs_read` (reads
  `~/workspace/casu/kb/dashboard-grammar-support.md` when present, else a
  built-in minimal), `diagnostics` (own instance only).

bindings are declarative source-name strings (`tasks:needs-you`,
`counts:open`, `series:week`, `catalog:projects`, `record:focus`,
`notes:digest`); the server resolves them against the instance's task rows,
shaped to each component's declared data shape, for `renderDashboard`.

## builder ui

`GET /` is the login page when logged out and the dashboard + builder when
logged in: catalogue add, unit binding/settings edit, reorder up/down,
remove, template apply/save, export/import, public-view toggle, task
add/list/mark-done, token mint/revoke, audit view. mobile-first (390px),
status/priority/encryption shown as glyph + text, never color alone,
lowercase copy except proper nouns, `autocomplete="username"` /
`autocomplete="current-password"` on login and never `autocomplete="off"`
anywhere.

## owed device step: passkey enrollment

the login page has a use-passkey button and `POST /api/passkey/options`
returns a real webauthn options shape (challenge, rp, user,
pubkeycredparams). enrollment and verification
(`/api/passkey/enroll`, `/api/passkey/verify`) return an honest 501 until
the ceremony is built and tested on a real device. owed: oz enrolls a
passkey on his phone, then enroll/verify get implemented against that
device check. until then passcode login is the working path.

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
  a single json file written whole on each mutation — fine for v1 scale,
  not a database; concurrent writers will clobber.
- token values are bearer credentials: anyone holding one acts as that
  class on that instance until revoked. there is no expiry yet.
- passkey login does not work yet (see owed device step above); the button
  attempts the ceremony and falls back to passcode with an honest message.
- nothing here is deployed; canonical flip, dns, and real provisioning are
  separate deliberate acts.
