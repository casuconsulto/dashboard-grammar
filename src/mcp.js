// dashboard grammar: mcp endpoint (json-rpc 2.0).
//
// two token classes, both scoped to one instance:
// - wiring: declarative dashboard wiring only (components/templates/units/
//   bindings/settings/theme/overlay/export/import/revisions). no task
//   content, no code execution.
// - task: task rows only. for encrypted instances task content comes back as
//   ciphertext + plaintext metadata; the mcp caller decrypts with the agent
//   copy of the instance key if it holds one. the server does not decrypt
//   for token callers.
// describe/docs/diagnostics/audit are readable by either class, own
// instance only, and describe output is filtered to the caller's class.
// tools/list is filtered by class, and tools/call enforces the same filter
// (listing is not the security boundary, calling checks again).
//
// usability contract (specs/dashboard-mcp-usability.md): initialize carries
// the mental map, describe teaches each tool in-band, every error is
// structured {code, message, path?, hint, docsRef?} with codes from the
// support-store catalog, mutating wiring tools accept dryRun, and every
// tools/call is audited by the caller-supplied auditCall hook.

export const GRAMMAR_VERSION = 1;
export const THEME_VERSION = 1;
export const TOOLSET_VERSION = "1.1.0";
export const VERSIONS = {
  grammarVersion: GRAMMAR_VERSION,
  themeVersion: THEME_VERSION,
  toolsetVersion: TOOLSET_VERSION,
};

// ---------- structured teaching errors ----------

// code -> default hint + support-store anchor. docsRef is searchable via
// docs_search; the catalog itself lives in the support store
// (casu kb dashboard-grammar-support.md, error catalog section).
export const ERROR_CATALOG = {
  "invalid-request": { hint: "send json-rpc 2.0: {jsonrpc:\"2.0\", id, method, params}", docsRef: "error catalog: invalid-request" },
  "unknown-method": { hint: "methods are initialize, ping, tools/list, tools/call", docsRef: "error catalog: unknown-method" },
  "unknown-tool": { hint: "call describe with no arguments for the tool index your token class can call", docsRef: "error catalog: unknown-tool" },
  "invalid-argument": { hint: "call describe {tool:\"<name>\"} for the argument shape and an example call", docsRef: "error catalog: invalid-argument" },
  "token-scope-refused": { hint: "the other token class exists and only the tenant grants it, from their own session; support never widens a grant", docsRef: "error catalog: token-scope-refused" },
  "token-expired": { hint: "the tenant re-grants or rotates the token from their own session", docsRef: "error catalog: token-expired" },
  "token-revoked": { hint: "the tenant re-grants if they still want this access", docsRef: "error catalog: token-revoked" },
  "cross-tenant-refused": { hint: "tokens are scoped to one instance; do not name another instanceId — your token already knows its instance", docsRef: "error catalog: cross-tenant-refused" },
  "unknown-component": { hint: "call list_components; overlay components are namespaced \"<username>:<name>\" and must be added with add_overlay_component first", docsRef: "error catalog: unknown-component" },
  "unknown-shape": { hint: "dataShape is one of list-of-records, series, count, record; check list_components for the component's shape", docsRef: "error catalog: unknown-shape" },
  "grammar-version-unsupported": { hint: "re-export at grammar version 1; do not hand-edit the version number down", docsRef: "error catalog: grammar-version-unsupported" },
  "theme-version-unsupported": { hint: "this theme format speaks version 1; re-export at theme version 1", docsRef: "error catalog: theme-version-unsupported" },
  "validation-failed": { hint: "the message names the path and the fix; correct that field and retry, dryRun first", docsRef: "error catalog: validation-failed" },
  "wiring-source-unknown": { hint: "call list_providers for produced content types, or use a local binding like tasks:needs-you", docsRef: "error catalog: wiring-source-unknown" },
  "provider-not-ready": { hint: "call describe_provider for this instance's state and the setup step; credential setup is a tenant-session ceremony, never a secret sent over mcp", docsRef: "error catalog: provider-not-ready" },
  "unknown-provider": { hint: "call list_providers for provider ids", docsRef: "error catalog: unknown-provider" },
  "unknown-unit": { hint: "call list_units for unit ids on this dashboard", docsRef: "error catalog: unknown-unit" },
  "unknown-pane": { hint: "call list_units for pane ids on this dashboard", docsRef: "error catalog: unknown-pane" },
  "unknown-template": { hint: "call list_templates for template ids", docsRef: "error catalog: unknown-template" },
  "overlay-conflict": { hint: "remove the existing overlay component first to redefine it, or pick a new namespaced id", docsRef: "error catalog: overlay-conflict" },
  "overlay-in-use": { hint: "remove or rebind the units using this overlay component first (list_units shows them)", docsRef: "error catalog: overlay-in-use" },
  "unknown-overlay-component": { hint: "call list_overlay for this instance's overlay component ids", docsRef: "error catalog: unknown-overlay-component" },
  "theme-validation-failed": { hint: "the message names the token/type/path and expected form; call list_theme_tokens for known tokens and types", docsRef: "error catalog: theme-validation-failed" },
  "unknown-theme": { hint: "built-in themes are default and hub; or pass a theme definition object (get_theme shows the shape)", docsRef: "error catalog: unknown-theme" },
  "unknown-token": { hint: "call list_theme_tokens; your own tokens live in your namespace, e.g. \"<username>:glow\"", docsRef: "error catalog: unknown-token" },
  "unknown-token-type": { hint: "declare it with define_token_type (namespaced, e.g. \"<username>:soft-shadow\"), use a primitive type, or declare a fallback", docsRef: "error catalog: unknown-token-type" },
  "unknown-component-slot": { hint: "call list_theme_tokens for component slots and their styleable properties", docsRef: "error catalog: unknown-component-slot" },
  "theme-value-invalid": { hint: "theme values are validated per type; arbitrary css/js (url(), braces, semicolons, markup) never reaches a stylesheet", docsRef: "error catalog: theme-value-invalid" },
  "key-required": { hint: "encrypted instance: encrypt content client-side with the agent key copy and send contentCipher; the server never decrypts for token callers and plaintext is refused", docsRef: "error catalog: key-required" },
  "decrypt-failed": { hint: "decryption is caller-side with the agent key copy; check you hold this instance's key", docsRef: "error catalog: decrypt-failed" },
  "import-rejected": { hint: "import is all-or-nothing and nothing was imported; fix the named ids/paths and retry with dryRun:true first", docsRef: "error catalog: import-rejected" },
  "task-not-found": { hint: "call task_list or task_filter for task ids on this instance", docsRef: "error catalog: task-not-found" },
  "revision-not-found": { hint: "call list_revisions; retention is the last 50 revisions per instance", docsRef: "error catalog: revision-not-found" },
  "feed-unreachable": { hint: "check diagnostics for provider state and last success", docsRef: "error catalog: feed-unreachable" },
  "audit-unavailable": { hint: "host-side failure; the action was refused rather than done unaudited", docsRef: "error catalog: audit-unavailable" },
  "internal-error": { hint: "retry once; if it persists, diagnostics + support_propose with this code verbatim", docsRef: "error catalog: internal-error" },
};

export class TeachingError extends Error {
  constructor(code, message, { path = null, hint = null, docsRef = null } = {}) {
    super(message);
    this.name = "TeachingError";
    this.code = ERROR_CATALOG[code] ? code : "internal-error";
    this.path = path;
    this.hint = hint || ERROR_CATALOG[this.code].hint;
    this.docsRef = docsRef || ERROR_CATALOG[this.code].docsRef;
  }
  toStructured() {
    return structuredError(this);
  }
}

export function teachingError(code, message, opts) {
  return new TeachingError(code, message, opts);
}

// classify a plain error message from the grammar/theme/provider/store
// layers into a catalog code. those layers already write teaching
// messages ("path: problem — fix: ..."); preserve message + path + fix.
export function classifyError(err) {
  if (err instanceof TeachingError) return err;
  const message = String(err?.message || err || "unknown error");
  const lower = message.toLowerCase();
  let code = "validation-failed";
  if (/unknown component slot|has no styleable property/.test(lower)) code = "unknown-component-slot";
  else if (/unknown component|no such component/.test(lower)) code = "unknown-component";
  else if (/unknown (data )?shape|datashape/.test(lower)) code = "unknown-shape";
  else if (/unsupported grammar version|grammar version/.test(lower)) code = "grammar-version-unsupported";
  else if (/unsupported theme version|theme\.version/.test(lower)) code = "theme-version-unsupported";
  else if (/unknown theme/.test(lower)) code = "unknown-theme";
  else if (/unknown token type/.test(lower)) code = "unknown-token-type";
  else if (/unknown token/.test(lower)) code = "unknown-token";
  else if (/^theme[.:]|theme\.tokens|theme\.components|theme\.typography|theme\.layout|theme\.chrome|theme\.name|theme\.structure|doc\.shell\.theme/.test(lower)) {
    code = /not a valid|never|url\(|markup|semicolon/.test(lower) ? "theme-value-invalid" : "theme-validation-failed";
  }
  else if (/needs provider|provider .*state is|not ready/.test(lower)) code = "provider-not-ready";
  else if (/unknown provider/.test(lower)) code = "unknown-provider";
  else if (/unknown binding|no provider produces|wiring source/.test(lower)) code = "wiring-source-unknown";
  else if (/no such unit|no unit with id/.test(lower)) code = "unknown-unit";
  else if (/no pane with id/.test(lower)) code = "unknown-pane";
  else if (/no such template/.test(lower)) code = "unknown-template";
  else if (/already exists on this instance|conflicts with this instance/.test(lower)) code = "overlay-conflict";
  else if (/is in use by unit/.test(lower)) code = "overlay-in-use";
  else if (/no such overlay component/.test(lower)) code = "unknown-overlay-component";
  else if (/overlay component/.test(lower)) code = "validation-failed";
  else if (/no such task/.test(lower)) code = "task-not-found";
  else if (/no such revision|revision .* not/.test(lower)) code = "revision-not-found";
  else if (/contentcipher|plaintext content is not accepted|encrypt client-side/.test(lower)) code = "key-required";
  else if (/could not decrypt|decrypt/.test(lower)) code = "decrypt-failed";
  else if (/cross-tenant/.test(lower)) code = "cross-tenant-refused";
  else if (/token expired/.test(lower)) code = "token-expired";
  else if (/requires a .* token|session required/.test(lower)) code = "token-scope-refused";
  else if (/is required|must be|needs|not valid json/.test(lower)) code = "invalid-argument";
  else if (/invalid grammar doc/.test(lower)) {
    const inner = classifyError(new Error(message.replace(/^invalid grammar doc:\s*/i, "")));
    return new TeachingError(inner.code === "invalid-argument" ? "validation-failed" : inner.code,
      message, { path: inner.path, hint: inner.hint });
  }
  const pathMatch = message.match(/^([a-z][\w-]*(?:\.[\w:-]+|\[\d+\])*):\s/);
  const fixMatch = message.match(/— fix:\s*(.+)$/);
  return new TeachingError(code, message, {
    path: err?.path || (pathMatch ? pathMatch[1] : null),
    hint: fixMatch ? fixMatch[1] : null,
  });
}

export function structuredError(err) {
  const e = classifyError(err);
  const out = { code: e.code, message: e.message };
  if (e.path) out.path = e.path;
  out.hint = e.hint;
  out.docsRef = e.docsRef;
  return out;
}

// ---------- tool catalogue + describe metadata ----------

const obj = (properties = {}, required = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: true,
});
const str = { type: "string" };
const bool = { type: "boolean" };
const dry = { dryRun: bool, preview: bool };

const MUTATING = new Set([
  "add_unit", "remove_unit", "reorder_unit", "set_binding", "set_settings",
  "apply_template", "save_template", "import_dashboard",
  "add_overlay_component", "remove_overlay_component", "rollback",
  "set_theme", "define_token_type", "set_token", "remove_token",
  "set_component_binding", "import_theme",
]);

// hand-written describe entries: purpose / when / when-not / example call /
// example result / error codes. examples use synthetic ids only.
const DESCRIBE = {
  describe: { purpose: "teach the mental map and any tool your token class can call", when: "first move, and whenever unsure of a tool's shape", whenNot: "never harmful; it changes nothing", exampleCall: { tool: "add_unit" }, exampleResult: { tool: "add_unit", class: "wiring", purpose: "…", exampleCall: { componentId: "task-list", dryRun: true } }, errors: ["unknown-tool", "token-scope-refused"] },
  list_components: { purpose: "catalogue of components that can become units, with purpose, dataShape, settingsSchema, example binding", when: "before add_unit; to learn what shapes exist", whenNot: "to see what is already on the dashboard (list_units)", exampleCall: {}, exampleResult: { components: [{ id: "task-list", purpose: "actionable rows…", dataShape: "list-of-records", settingsSchema: { limit: { type: "number" } }, exampleBinding: "tasks:needs-you" }] }, errors: [] },
  list_templates: { purpose: "dashboard templates with purpose and unit summary", when: "starting a dashboard or comparing starting points", whenNot: "to inspect the current doc (list_units / export_dashboard)", exampleCall: {}, exampleResult: { templates: [{ id: "projects", purpose: "…", unitSummary: { unitCount: 3 } }] }, errors: [] },
  list_units: { purpose: "units on this dashboard in order, with component, pane, binding, provider state, revision/hash", when: "orienting; before any unit mutation", whenNot: "reading task content (task class only)", exampleCall: {}, exampleResult: { units: [{ id: "needs-you-list", component: "task-list", paneId: "main", binding: "tasks:needs-you", provider: { id: "local-tasks", state: "ready" } }], revision: 4, hash: "…" }, errors: [] },
  add_unit: { purpose: "add a unit (component + binding + settings) to a pane", when: "building the dashboard up one section at a time", whenNot: "replacing the whole doc (apply_template / import_dashboard)", exampleCall: { componentId: "task-list", binding: "tasks:needs-you", settings: { limit: 10 }, dryRun: true }, exampleResult: { dryRun: true, diff: { unitsAdded: ["unit-…"] }, revision: 4, hash: "…", warnings: [] }, errors: ["unknown-component", "unknown-pane", "provider-not-ready", "validation-failed"] },
  remove_unit: { purpose: "remove one unit by id", when: "a section should go away", whenNot: "hiding data temporarily (rebind or change settings)", exampleCall: { unitId: "needs-you-list", dryRun: true }, exampleResult: { diff: { unitsRemoved: ["needs-you-list"] }, revision: 5, hash: "…" }, errors: ["unknown-unit"] },
  reorder_unit: { purpose: "reorder units: full ordered id list, or unitId + toIndex within its pane", when: "changing section order", whenNot: "moving a unit between panes (remove + add)", exampleCall: { unitId: "needs-you-list", toIndex: 0, dryRun: true }, exampleResult: { diff: { unitsMoved: [{ unitId: "needs-you-list", from: 2, to: 0 }] }, revision: 5 }, errors: ["unknown-unit", "invalid-argument"] },
  set_binding: { purpose: "point a unit at a different declarative data binding (content type via a provider)", when: "a section should show different data", whenNot: "changing appearance (theme tools / set_settings)", exampleCall: { unitId: "needs-you-list", binding: "tasks:today", dryRun: true }, exampleResult: { diff: { bindingChanges: [{ unitId: "needs-you-list", from: "tasks:needs-you", to: "tasks:today" }] } }, errors: ["unknown-unit", "wiring-source-unknown", "provider-not-ready"] },
  set_settings: { purpose: "replace a unit's settings object (schema from list_components)", when: "tuning limit/label/variant for one unit", whenNot: "global look (theme tools)", exampleCall: { unitId: "needs-you-list", settings: { limit: 5 }, dryRun: true }, exampleResult: { diff: { settingsChanges: [{ unitId: "needs-you-list" }] }, revision: 5 }, errors: ["unknown-unit", "validation-failed"] },
  apply_template: { purpose: "replace the dashboard doc with a template's doc", when: "starting from a known shape (e.g. projects)", whenNot: "small edits (unit tools); it replaces, so dryRun first", exampleCall: { templateId: "projects", dryRun: true }, exampleResult: { applied: "projects", diff: { unitsAdded: ["…"], unitsRemoved: ["…"] }, revision: 2 }, errors: ["unknown-template", "provider-not-ready", "validation-failed"] },
  save_template: { purpose: "save the current doc as a named template on this instance", when: "keeping a shape to re-apply later", whenNot: "backing up before a risky edit (revisions already do that)", exampleCall: { name: "my-shape" }, exampleResult: { id: "tpl_…", name: "my-shape", revision: 5 }, errors: ["invalid-argument"] },
  export_dashboard: { purpose: "export the grammar doc + overlay components + versions/revision/hash as portable json", when: "backup, moving a dashboard, verifying equivalence by hash", whenNot: "reading task content — export carries wiring only", exampleCall: {}, exampleResult: { export: "{…doc json…}", overlay: [], grammarVersion: 1, revision: 5, hash: "…" }, errors: [] },
  import_dashboard: { purpose: "import a grammar doc (object or exported json text) + optional overlay, replacing wiring all-or-nothing", when: "restoring an export or installing a doc built elsewhere", whenNot: "small edits; unknown components fail loud and nothing imports", exampleCall: { text: "{…exported doc…}", dryRun: true }, exampleResult: { diff: { unitsAdded: ["…"] }, revision: 6, hash: "…" }, errors: ["import-rejected", "unknown-component", "grammar-version-unsupported", "provider-not-ready"] },
  list_overlay: { purpose: "this instance's overlay components (declarative, tenant-namespaced)", when: "checking custom components before add_unit/import", whenNot: "global catalogue (list_components includes overlay too)", exampleCall: {}, exampleResult: { overlay: [{ id: "demo:my-counter", delegate: "counter-hero" }] }, errors: [] },
  add_overlay_component: { purpose: "add a declarative overlay component in your namespace delegating to a global component; never code, never shadowing a global", when: "a tenant-specific section shape the catalogue lacks", whenNot: "a plain catalogue unit suffices", exampleCall: { component: { id: "demo:my-counter", purpose: "…", when: "…", how: "…", shadow: "…", dataShape: "record", delegate: "counter-hero" }, dryRun: true }, exampleResult: { component: { id: "demo:my-counter" }, diff: { overlayAdded: ["demo:my-counter"] } }, errors: ["overlay-conflict", "unknown-component", "validation-failed"] },
  remove_overlay_component: { purpose: "remove an overlay component by id; refused while units use it", when: "retiring a custom component", whenNot: "units still reference it (remove/rebind them first)", exampleCall: { componentId: "demo:my-counter", dryRun: true }, exampleResult: { diff: { overlayRemoved: ["demo:my-counter"] } }, errors: ["overlay-in-use", "unknown-overlay-component"] },
  list_providers: { purpose: "data providers, content types they produce, scope, and this instance's state (credential ref kind only, never secrets)", when: "before binding a unit to a non-local content type", whenNot: "setting credentials up — that is a tenant-session ceremony", exampleCall: {}, exampleResult: { providers: [{ id: "local-tasks", scope: "tenant-private", instance: { state: "ready" } }] }, errors: [] },
  describe_provider: { purpose: "one provider in depth: produces, params schema, auth class, scope, ttl, failure mode, this instance's state + setup step", when: "a binding failed provider-not-ready, or planning a binding", whenNot: "sending credentials — no tool accepts usernames/passwords/raw secrets, ever", exampleCall: { providerId: "dashboard-feed-authed" }, exampleResult: { provider: { id: "dashboard-feed-authed", authClass: "server-env-bearer", instance: { state: "unconfigured", credentialRefKind: null }, setup: "tenant sets it up in the builder (providers)…" } }, errors: ["unknown-provider"] },
  list_revisions: { purpose: "doc revision history (monotonic revision + content hash), newest first, retention 50", when: "before rollback; verifying a mutation landed", whenNot: "task history — revisions cover doc+overlay only, never tasks/tokens/keys", exampleCall: {}, exampleResult: { revisions: [{ revision: 5, hash: "…", action: "unit.add" }], currentRevision: 5 }, errors: [] },
  rollback: { purpose: "restore doc+overlay to a prior revision, as a new audited revision", when: "an edit was wrong and cheaper to undo than fix forward", whenNot: "undoing task/token/key changes — rollback never touches those", exampleCall: { revision: 4, dryRun: true }, exampleResult: { rolledBackTo: 4, revision: 6, hash: "…(hash of revision 4)" }, errors: ["revision-not-found"] },
  get_theme: { purpose: "current theme: stored form, resolved definition, warnings, builtin name if any", when: "orienting before theme edits", whenNot: "listing every token value (list_theme_tokens)", exampleCall: {}, exampleResult: { theme: "default", definition: { name: "default", structure: "default", tokens: {} }, warnings: [] }, errors: [] },
  set_theme: { purpose: "set the whole theme: built-in name (default|hub) or a full definition object", when: "switching look wholesale or installing an imported definition", whenNot: "one token tweak (set_token)", exampleCall: { theme: "default", dryRun: true }, exampleResult: { definition: { name: "default" }, diff: { themeChanges: ["name"] }, warnings: [] }, errors: ["unknown-theme", "theme-validation-failed", "theme-value-invalid"] },
  list_theme_tokens: { purpose: "base + custom tokens with type/value/resolved value, custom token types, primitive types, component slots", when: "before set_token / set_component_binding; learning the token economy", whenNot: "rendered css (preview_theme)", exampleCall: {}, exampleResult: { tokens: [{ name: "paper", type: "color", value: "#111111", source: "base" }], tokenTypes: {}, primitiveTypes: ["color", "length"] }, errors: [] },
  define_token_type: { purpose: "declare a tenant-namespaced custom token type over a primitive validator", when: "your tokens need their own constraints (enum values, bounds, default/fallback)", whenNot: "a primitive type already says it", exampleCall: { name: "demo:soft-shadow", valueType: "shadow", default: "none", dryRun: true }, exampleResult: { diff: { themeChanges: ["tokenTypes.demo:soft-shadow"] } }, errors: ["theme-validation-failed", "invalid-argument"] },
  set_token: { purpose: "set one token: override a base token, or define/update a namespaced custom token", when: "tweaking the look one value at a time", whenNot: "binding a component slot to a token (set_component_binding)", exampleCall: { name: "demo:glow", type: "color", value: "#00e5d0", dryRun: true }, exampleResult: { diff: { themeChanges: ["tokens.demo:glow"] }, warnings: [] }, errors: ["unknown-token", "unknown-token-type", "theme-value-invalid"] },
  remove_token: { purpose: "remove a token from the definition (base overrides revert to base defaults)", when: "retiring a custom token or an override", whenNot: "a component binding still references it without a fallback — that fails loud", exampleCall: { name: "demo:glow", dryRun: true }, exampleResult: { diff: { themeChanges: ["tokens.demo:glow"] } }, errors: ["unknown-token", "theme-validation-failed"] },
  set_component_binding: { purpose: "bind a component slot property (e.g. unit.boxShadow) to a token or literal value", when: "applying your tokens to the chrome", whenNot: "defining the token itself (set_token first)", exampleCall: { slot: "unit", property: "boxShadow", token: "demo:glow", dryRun: true }, exampleResult: { diff: { themeChanges: ["components.unit.boxShadow"] } }, errors: ["unknown-component-slot", "unknown-token", "theme-value-invalid"] },
  export_theme: { purpose: "export the theme definition + versions as portable json", when: "backup or moving a look between instances", whenNot: "exporting the whole dashboard (export_dashboard carries theme inside the doc)", exampleCall: {}, exampleResult: { definition: { name: "demo-look", version: 1 }, themeVersion: 1, text: "{…}" }, errors: [] },
  import_theme: { purpose: "import a theme definition (object or json text), replacing the current theme", when: "installing an exported look", whenNot: "one-token edits; newer theme versions fail loud", exampleCall: { text: "{…exported theme…}", dryRun: true }, exampleResult: { definition: { name: "demo-look" }, diff: { themeChanges: ["name", "tokens"] } }, errors: ["theme-version-unsupported", "theme-validation-failed", "theme-value-invalid"] },
  preview_theme: { purpose: "render css fragment for a theme (or the current one) without applying it", when: "seeing consequence before set_theme/import_theme", whenNot: "applying — preview changes nothing", exampleCall: { theme: "hub" }, exampleResult: { definition: { name: "hub" }, css: "…", warnings: [] }, errors: ["unknown-theme", "theme-validation-failed"] },
  task_create: { purpose: "create a task; on encrypted instances send contentCipher (encrypt caller-side with the agent key copy) + plaintext metadata", when: "adding work items under a task token", whenNot: "wiring changes; plaintext title/body/notes on an encrypted instance are refused (key-required)", exampleCall: { contentCipher: { alg: "aes-gcm-256", iv: "…", ct: "…" }, status: "open", priority: "normal", group: "today" }, exampleResult: { id: "task_…", status: "open", contentCipher: { iv: "…", ct: "…" }, encrypted: true }, errors: ["key-required", "invalid-argument"] },
  task_list: { purpose: "list tasks; encrypted instances return ciphertext + plaintext metadata (status/priority/due/group/timestamps), never plaintext content", when: "reading the queue; decrypt caller-side if you hold the key grant", whenNot: "expecting the server to decrypt for a token — it never does", exampleCall: {}, exampleResult: { tasks: [{ id: "task_…", status: "open", contentCipher: { iv: "…", ct: "…" } }] }, errors: [] },
  task_update: { purpose: "update task metadata and/or content (contentCipher on encrypted instances) by id", when: "moving status/priority/due/group or rewriting content you encrypted", whenNot: "partial plaintext edits on encrypted instances without the key", exampleCall: { id: "task_…", status: "done" }, exampleResult: { id: "task_…", status: "done", contentCipher: { iv: "…", ct: "…" } }, errors: ["task-not-found", "key-required"] },
  task_filter: { purpose: "filter tasks by plaintext metadata: status, priority, group, dueBefore, dueAfter", when: "narrowing the queue without decrypting anything", whenNot: "searching content — content is ciphertext to the server", exampleCall: { status: "open", group: "today" }, exampleResult: { tasks: [{ id: "task_…", status: "open", group: "today" }] }, errors: [] },
  docs_search: { purpose: "search the support store (runbooks, error catalog, mcp/theme sections)", when: "an error code or procedure is unfamiliar; depth beyond describe", whenNot: "a prerequisite — describe + initialize should already orient you", exampleCall: { query: "provider-not-ready" }, exampleResult: { hits: [{ line: 123, text: "- `provider-not-ready` — …" }] }, errors: ["invalid-argument"] },
  docs_read: { purpose: "read the support store text", when: "docs_search hits need surrounding context", whenNot: "routine orientation (describe is smaller)", exampleCall: {}, exampleResult: { source: "…", text: "# dashboard-grammar-support…" }, errors: [] },
  diagnostics: { purpose: "own-instance diagnostics: units, provider states, token scopes, revision/hash, versions, recent error codes; no content", when: "something looks wrong; before support_propose", whenNot: "another tenant — always own instance only", exampleCall: {}, exampleResult: { instanceId: "inst_…", revision: 5, unitCount: 3, providers: [{ id: "local-tasks", state: "ready" }] }, errors: [] },
  list_audit: { purpose: "this instance's audit log, paged newest first; every tools/call incl. refusals and dry-runs, args summarized as ids/paths never content/secrets", when: "verifying your own actions landed; showing the tenant what happened", whenNot: "reading task content — the log never carries it", exampleCall: { limit: 20, offset: 0 }, exampleResult: { audit: [{ action: "mcp.call", detail: { tool: "add_unit", dryRun: true, resultCode: "ok" } }], total: 42, nextOffset: 20 }, errors: ["invalid-argument"] },
  support_propose: { purpose: "propose a support-store entry (runbook/error fix/friction) for curation; never writes the store directly", when: "you hit friction, an uncatalogued error, or a missing runbook", whenNot: "tenant content or secrets — proposals carry neither", exampleCall: { title: "error code x is not in the catalog", body: "what happened, what the hint should say…" }, exampleResult: { proposalId: "prop-1", state: "candidate" }, errors: ["invalid-argument"] },
};

export const MCP_TOOLS = [
  { name: "describe", class: "any", description: "mental map + tool index for your token class; {tool} teaches one tool (purpose/when/example/errors)", inputSchema: obj({ tool: str }) },
  { name: "list_components", class: "wiring", description: "list catalogue components (purpose, dataShape, settingsSchema, example binding) that can be added as units", inputSchema: obj() },
  { name: "list_templates", class: "wiring", description: "list dashboard templates with purpose and unit summary", inputSchema: obj() },
  { name: "list_units", class: "wiring", description: "list units on this dashboard in order: component, pane, binding, provider state, revision/hash", inputSchema: obj() },
  { name: "add_unit", class: "wiring", description: "add a unit from a catalogue component; binding is a declarative source name like tasks:needs-you; pass id to pin the unit id across dryRun/apply; dryRun validates + diffs, applies nothing", inputSchema: obj({ componentId: str, component: str, paneId: str, id: str, title: str, settings: { type: "object" }, binding: str, ...dry }) },
  { name: "remove_unit", class: "wiring", description: "remove a unit by id; dryRun supported", inputSchema: obj({ unitId: str, ...dry }, ["unitId"]) },
  { name: "reorder_unit", class: "wiring", description: "reorder units: full ordered id list, or unitId + toIndex; dryRun supported", inputSchema: obj({ order: { type: "array", items: str }, unitId: str, toIndex: { type: "number" }, ...dry }) },
  { name: "set_binding", class: "wiring", description: "set a unit's declarative data binding (source name string, e.g. tasks:needs-you); dryRun supported", inputSchema: obj({ unitId: str, binding: str, ...dry }, ["unitId", "binding"]) },
  { name: "set_settings", class: "wiring", description: "replace a unit's settings object; dryRun supported", inputSchema: obj({ unitId: str, settings: { type: "object" }, ...dry }, ["unitId", "settings"]) },
  { name: "apply_template", class: "wiring", description: "apply a template, replacing this dashboard's doc; dryRun first", inputSchema: obj({ templateId: str, ...dry }, ["templateId"]) },
  { name: "save_template", class: "wiring", description: "save the current dashboard as a named template on this instance; dryRun supported", inputSchema: obj({ name: str, ...dry }, ["name"]) },
  { name: "export_dashboard", class: "wiring", description: "export grammar doc + overlay + versions/revision/hash", inputSchema: obj() },
  { name: "import_dashboard", class: "wiring", description: "import a grammar doc (object or exported json text) + optional overlay, all-or-nothing; dryRun supported", inputSchema: obj({ doc: { type: "object" }, text: str, export: str, overlay: { type: "array" }, ...dry }) },
  { name: "list_overlay", class: "wiring", description: "list this instance's overlay components (declarative, tenant-namespaced)", inputSchema: obj() },
  { name: "add_overlay_component", class: "wiring", description: "add a declarative overlay component in your namespace delegating to a global; never code, never shadowing; dryRun supported", inputSchema: obj({ component: { type: "object" }, ...dry }, ["component"]) },
  { name: "remove_overlay_component", class: "wiring", description: "remove an overlay component by id (refused while units use it); dryRun supported", inputSchema: obj({ componentId: str, ...dry }, ["componentId"]) },
  { name: "list_providers", class: "wiring", description: "list data providers, content types they produce, scope, this instance's state (credential ref kind only, never secrets)", inputSchema: obj() },
  { name: "describe_provider", class: "wiring", description: "one provider: produces, params, auth class, scope, ttl, failure mode, this instance's state + setup step", inputSchema: obj({ providerId: str, id: str }) },
  { name: "list_revisions", class: "wiring", description: "doc revision history (revision + hash), newest first, retention 50", inputSchema: obj({ limit: { type: "number" }, offset: { type: "number" } }) },
  { name: "rollback", class: "wiring", description: "roll doc+overlay back to a revision, as a new audited revision; never tasks/tokens/keys; dryRun supported", inputSchema: obj({ revision: { type: "number" }, ...dry }, ["revision"]) },
  { name: "get_theme", class: "wiring", description: "current theme: stored form, resolved definition, warnings, builtin", inputSchema: obj() },
  { name: "set_theme", class: "wiring", description: "set whole theme: built-in name (default|hub) or definition object; dryRun supported", inputSchema: obj({ theme: {}, definition: { type: "object" }, name: str, ...dry }) },
  { name: "list_theme_tokens", class: "wiring", description: "base + custom tokens (type/value/resolved), token types, primitive types, component slots", inputSchema: obj() },
  { name: "define_token_type", class: "wiring", description: "declare a tenant-namespaced custom token type over a primitive validator; dryRun supported", inputSchema: obj({ name: str, valueType: str, values: { type: "array", items: str }, min: { type: "number" }, max: { type: "number" }, default: {}, fallback: {}, description: str, definition: { type: "object" }, ...dry }, ["name"]) },
  { name: "set_token", class: "wiring", description: "set one token: base override or namespaced custom token {name,type,value,fallback?}; dryRun supported", inputSchema: obj({ name: str, type: str, value: {}, ref: str, fallback: {}, description: str, token: { type: "object" }, ...dry }) },
  { name: "remove_token", class: "wiring", description: "remove a token from the theme definition; dryRun supported", inputSchema: obj({ name: str, ...dry }, ["name"]) },
  { name: "set_component_binding", class: "wiring", description: "bind a component slot property to a token or literal value; dryRun supported", inputSchema: obj({ slot: str, component: str, property: str, token: str, value: {}, fallback: {}, binding: {}, ...dry }, ["property"]) },
  { name: "export_theme", class: "wiring", description: "export theme definition + versions as portable json", inputSchema: obj() },
  { name: "import_theme", class: "wiring", description: "import a theme definition (object or json text), replacing current theme; dryRun supported", inputSchema: obj({ theme: {}, definition: { type: "object" }, text: str, ...dry }) },
  { name: "preview_theme", class: "wiring", description: "preview css fragment for a theme (default: current) without applying", inputSchema: obj({ theme: {}, definition: { type: "object" }, name: str }) },
  { name: "task_create", class: "task", description: "create a task; encrypted instances: send contentCipher + metadata, plaintext content is refused", inputSchema: obj({ title: str, body: str, notes: str, contentCipher: { type: "object" }, status: str, priority: str, due: str, group: str }) },
  { name: "task_list", class: "task", description: "list tasks; encrypted instances return ciphertext + plaintext metadata, server never decrypts for tokens", inputSchema: obj() },
  { name: "task_update", class: "task", description: "update task metadata and/or content (contentCipher on encrypted instances) by id", inputSchema: obj({ id: str, title: str, body: str, notes: str, contentCipher: { type: "object" }, status: str, priority: str, due: str, group: str }, ["id"]) },
  { name: "task_filter", class: "task", description: "filter tasks by plaintext metadata: status, priority, group, dueBefore, dueAfter", inputSchema: obj({ status: str, priority: str, group: str, dueBefore: str, dueAfter: str }) },
  { name: "docs_search", class: "any", description: "search the dashboard grammar support docs", inputSchema: obj({ query: str }, ["query"]) },
  { name: "docs_read", class: "any", description: "read the dashboard grammar support docs", inputSchema: obj() },
  { name: "diagnostics", class: "any", description: "diagnostics for this token's own instance only (units, providers, revision, token scopes, recent errors; no content)", inputSchema: obj() },
  { name: "list_audit", class: "any", description: "own instance audit log, paged newest first; every tools/call incl refusals/dry-runs, args as ids/paths only", inputSchema: obj({ limit: { type: "number" }, offset: { type: "number" } }) },
  { name: "support_propose", class: "any", description: "propose a support-store entry (runbook/error fix/friction) for curation; never writes the store directly", inputSchema: obj({ title: str, body: str }, ["title", "body"]) },
];

export function isMutatingTool(name) {
  return MUTATING.has(name);
}

export function toolsForClass(tokenClass) {
  return MCP_TOOLS
    .filter((t) => tokenClass === "session" || t.class === "any" || t.class === tokenClass)
    .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

export const MENTAL_MAP = {
  nouns: {
    instance: "one tenant, one dashboard doc; your token is scoped to exactly one instance and naming another is refused",
    unit: "one section on the dashboard: component + binding + settings, living in a pane, in order",
    component: "registry contract: declared dataShape (list-of-records|series|count|record) + settings schema; catalogue via list_components, tenant overlay components are namespaced \"<username>:<name>\"",
    provider: "where data comes from; a content type is what the data is; binding = unit + content type + provider + params; provider state must be ready (degraded renders stale-marked) or binding fails loud naming provider/state/setup",
    theme: "shell.theme in the doc: tokens (incl. tenant-namespaced custom tokens + custom token types), component slot bindings, chrome/layout; built-ins default|hub, custom definitions are portable json",
  },
  tokenClasses: {
    wiring: "doc/theme/units/bindings/templates/overlay/export/import/revisions; no task content",
    task: "task primitives only; no wiring",
    any: "describe, docs_search, docs_read, diagnostics, list_audit, support_propose — both classes",
    note: "the other class exists and only the tenant grants it from their own session; grant/revoke/rotate and passkey/passcode are tenant-session only, never token. tokens are scoped to one instance, expiring, hash-only at rest, shown once at mint.",
  },
  encryptionBoundary: "on an encrypted instance, task tools return ciphertext (contentCipher) + plaintext metadata (status/priority/due/group/timestamps); title/body/notes decrypt caller-side only with the agent key copy if you hold that grant. the server never decrypts for token callers: token alone = ciphertext, token + key = content, a wiring token alone reads no task content. send new content as contentCipher; plaintext content from a token is refused. a passkey session is keyLocked (no prf unwrapping yet) until passcode login; a forgotten passcode with no key copy means content is unrecoverable — the host holds no key. audit records operations, never content.",
  posture: "dry-run first for structure: every mutating wiring tool accepts dryRun:true (validates, returns diff + warnings + resulting revision/hash + preview fragment where sensible, applies nothing); apply is the same call without dryRun. every applied mutation bumps the doc revision (monotonic int + content hash) and returns both; list_revisions + rollback make mistakes cheap (retention 50; rollback never touches tasks, tokens, or keys). errors are structured {code, message, path?, hint, docsRef?} — follow the hint, docs_search the code for depth.",
  firstMoves: [
    "describe {} — mental map + your class's tool index",
    "wiring: list_units, list_components, list_templates, list_providers, get_theme",
    "task: task_list / task_filter (ciphertext + metadata on encrypted instances)",
    "mutate with dryRun:true, read diff/warnings/preview, then apply",
    "verify with list_units / diagnostics / list_audit; rollback if wrong",
  ],
};

export function initializeInstructions(tokenClass) {
  const cls = tokenClass === "session" ? "tenant session (both classes)" : `${tokenClass} token`;
  return [
    `dashboard grammar mcp, toolset ${TOOLSET_VERSION}, grammar version ${GRAMMAR_VERSION}, theme version ${THEME_VERSION}. you hold a ${cls}, scoped to one instance.`,
    `mental map: instance = ${MENTAL_MAP.nouns.instance}. unit = ${MENTAL_MAP.nouns.unit}. component = ${MENTAL_MAP.nouns.component}. provider/content-type = ${MENTAL_MAP.nouns.provider}. theme = ${MENTAL_MAP.nouns.theme}.`,
    `token classes: wiring = ${MENTAL_MAP.tokenClasses.wiring}. task = ${MENTAL_MAP.tokenClasses.task}. any = ${MENTAL_MAP.tokenClasses.any}. ${MENTAL_MAP.tokenClasses.note}`,
    `encryption boundary: ${MENTAL_MAP.encryptionBoundary}`,
    `posture: ${MENTAL_MAP.posture}`,
    `first moves: ${MENTAL_MAP.firstMoves.join("; ")}.`,
  ].join("\n");
}

// describe output, filtered to the caller's class. no args = mental map +
// index; {tool} = one tool's teaching entry. a tool outside the caller's
// class is refused without advertising its details.
export function describeTools(tokenClass, args = {}) {
  const visible = MCP_TOOLS.filter(
    (t) => tokenClass === "session" || t.class === "any" || t.class === tokenClass);
  const wanted = args?.tool || args?.name;
  if (!wanted) {
    return {
      ...VERSIONS,
      tokenClass,
      mentalMap: MENTAL_MAP,
      tools: visible.map((t) => ({
        name: t.name, class: t.class, description: t.description,
        mutating: MUTATING.has(t.name),
        ...(MUTATING.has(t.name) ? { dryRun: true } : {}),
      })),
      otherClass: tokenClass === "session" ? null
        : `a ${tokenClass === "wiring" ? "task" : "wiring"} token class also exists; only the tenant grants it, from their own session`,
    };
  }
  const tool = MCP_TOOLS.find((t) => t.name === wanted);
  if (!tool) throw teachingError("unknown-tool", `unknown tool: ${wanted}`);
  if (tokenClass !== "session" && tool.class !== "any" && tool.class !== tokenClass) {
    throw teachingError("token-scope-refused",
      `tool ${wanted} requires a ${tool.class} token; you hold a ${tokenClass} token`);
  }
  const d = DESCRIBE[tool.name] || {};
  return {
    ...VERSIONS,
    tool: tool.name,
    class: tool.class,
    description: tool.description,
    purpose: d.purpose,
    when: d.when,
    whenNot: d.whenNot,
    mutating: MUTATING.has(tool.name),
    ...(MUTATING.has(tool.name)
      ? { dryRun: "accepts dryRun:true (validate + diff + warnings + resulting revision/hash + preview, applies nothing) and preview:true on apply" }
      : {}),
    inputSchema: tool.inputSchema,
    exampleCall: d.exampleCall,
    exampleResult: d.exampleResult,
    errors: (d.errors || []).map((code) => ({
      code, hint: ERROR_CATALOG[code]?.hint, docsRef: ERROR_CATALOG[code]?.docsRef,
    })),
    ...(tool.class === "task" ? { encryptionBoundary: MENTAL_MAP.encryptionBoundary } : {}),
  };
}

// args summary for audit: ids/paths/keys/counts only — never content,
// secrets, token values, queries, or free text.
const SUMMARY_ID_FIELDS = [
  "componentId", "paneId", "templateId", "providerId",
  "id", "revision", "slot", "property", "token", "name", "binding",
  "status", "priority", "tool",
];
export function summarizeArgs(name, args = {}) {
  const summary = { keys: Object.keys(args || {}).sort() };
  for (const field of SUMMARY_ID_FIELDS) {
    const v = args?.[field];
    if (typeof v === "string" && v.length <= 120) summary[field] = v;
    else if (typeof v === "number") summary[field] = v;
  }
  // unitId / component ids are ids, not content
  if (typeof args?.unitId === "string") summary.unitId = args.unitId;
  if (typeof args?.component === "string") summary.componentId = args.component;
  if (args?.component && typeof args.component === "object" && typeof args.component.id === "string") {
    summary.componentId = args.component.id;
    if (typeof args.component.delegate === "string") summary.delegate = args.component.delegate;
  }
  if (Array.isArray(args?.order)) summary.orderCount = args.order.length;
  if (Array.isArray(args?.overlay)) summary.overlayCount = args.overlay.length;
  if (args?.settings && typeof args.settings === "object") summary.settingsKeys = Object.keys(args.settings).sort();
  if (typeof args?.text === "string") summary.textLength = args.text.length;
  if (typeof args?.body === "string") summary.bodyLength = args.body.length;
  if (typeof args?.title === "string") summary.titleLength = args.title.length;
  if (args?.doc && typeof args.doc === "object" && typeof args.doc.name === "string") summary.docName = args.doc.name;
  if (typeof args?.theme === "string") summary.themeName = args.theme;
  if (args?.theme && typeof args.theme === "object" && typeof args.theme.name === "string") summary.themeName = args.theme.name;
  if (args?.definition && typeof args.definition === "object" && typeof args.definition.name === "string") summary.themeName = args.definition.name;
  if (args?.contentCipher) summary.contentCipher = true;
  if (args?.dryRun) summary.dryRun = true;
  return summary;
}

function rpcError(id, code, structured) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message: structured.message, data: structured },
  };
}

// ops: map of tool name -> async (args) => json-serializable result,
// supplied by server.js, already bound to the token's instance.
// auditCall({tool, args, dryRun, resultCode, error?, result?}) is invoked
// for every tools/call incl. refusals; describe is served here so its
// class filtering cannot drift from tools/list.
export async function handleMcp(body, { tokenClass, ops, auditCall = null }) {
  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(body?.id, -32600,
      structuredError(teachingError("invalid-request", "invalid json-rpc request")));
  }
  const id = body.id ?? null;

  if (body.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: body.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "dashboard-grammar", version: TOOLSET_VERSION },
        instructions: initializeInstructions(tokenClass),
        ...VERSIONS,
        tokenClass,
      },
    };
  }
  if (body.method === "notifications/initialized") return null;
  if (body.method === "ping") return { jsonrpc: "2.0", id, result: {} };

  if (body.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: toolsForClass(tokenClass) } };
  }

  if (body.method === "tools/call") {
    const name = body.params?.name;
    const args = body.params?.arguments || {};
    const dryRun = Boolean(args?.dryRun);
    const audit = (resultCode, extra = {}) => {
      try {
        auditCall?.({ tool: name, args, dryRun, resultCode, ...extra });
      } catch { /* never mask the tool result with an audit-hook failure */ }
    };
    const tool = MCP_TOOLS.find((t) => t.name === name);
    if (!tool) {
      const structured = structuredError(teachingError("unknown-tool", `unknown tool: ${name}`));
      audit(structured.code, { error: structured });
      return rpcError(id, -32602, structured);
    }
    if (tokenClass !== "session" && tool.class !== "any" && tool.class !== tokenClass) {
      const structured = structuredError(teachingError("token-scope-refused",
        `tool ${name} requires a ${tool.class} token; you hold a ${tokenClass} token`));
      audit(structured.code, { error: structured });
      return rpcError(id, -32001, structured);
    }
    try {
      let result;
      if (name === "describe") {
        result = describeTools(tokenClass, args);
      } else {
        const op = ops?.[name];
        if (!op) throw teachingError("unknown-tool", `tool not implemented: ${name}`);
        result = await op(args);
      }
      audit("ok", { result });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
          isError: false,
        },
      };
    } catch (err) {
      const structured = structuredError(err);
      audit(structured.code, { error: structured });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: structured }) }],
          structuredContent: { error: structured },
          isError: true,
        },
      };
    }
  }

  return rpcError(id, -32601,
    structuredError(teachingError("unknown-method", `unknown method: ${body.method}`)));
}
