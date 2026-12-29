// dashboard grammar v1, slice c: server, tenancy, tokens/audit, builder ui.
// javascript/bun only, no dependencies.
//
// ratified shape:
// - one host, everyone logs in at the same path with username + passcode,
//   plus a use-passkey button. manual provisioning only, no signup route.
// - a session is bound to exactly one instance; naming another instance in
//   any request is refused (403), for sessions and tokens alike.
// - public /view/<instanceId> is per-instance opt-in, default off, and never
//   decrypts: metadata and counts only.
// - split-field encryption: task title/body/notes are aes-gcm ciphertext in
//   the store; status/priority/due/group/timestamps are plaintext metadata.
//   the unwrapped instance key exists only in server memory for the life of
//   a logged-in session (see README for honest limits).
// - two token classes (task / wiring), minted and revoked by the tenant from
//   a session, shown once, hash-only at rest, every mutation audited.
// - wiring is declarative only: units, bindings, settings, templates.
//
// grammar core (slice a/b, built in parallel) is imported, not duplicated:
//   src/grammar.js  validateGrammarDoc, instantiateTemplate, exportDoc,
//                   importDoc, unit ops (addUnit/removeUnit/...), mergeOverlay
//   src/registry.js component/template catalogue
//   src/render.js   renderDashboard
// if the core is absent the server still runs auth/tasks/tokens/mcp and does
// minimal structural unit edits on doc.units; catalogue/render degrade to
// empty/listing. adapter probing tolerates signature drift; see loadGrammar.
//
// passkeys (slice b): real webauthn enroll + verify, per-host rp id
// (request host, or configured rpId as a registrable suffix of it),
// residentKey required, transports internal+hybrid, user verification
// required, attestation none. enrollment is session-only; challenges are
// single-use and bound to tenant (and session, for enrollment). passcode
// stays bootstrap/fallback. a passkey session does not unwrap the instance
// key (no prf yet) — encrypted content stays ciphertext until passcode
// login. owed device check: oz enrolls on his phone; synthetic
// authenticator tests prove the ceremony math, not that device.
// tokens carry expiresAt (tenant-chosen within bounds, default 90d);
// expired tokens are refused on rest + mcp and the refusal is audited.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  Store, provisionInstance, audit, isTokenExpired, resolveTokenExpiry,
  ensureRevisions, commitRevision, currentRevision, docHash, REVISION_RETENTION,
} from "./store.js";
import {
  makePasscodeVerifier,
  verifyPasscode,
  wrapInstanceKeyForPasscode,
  unwrapInstanceKeyWithPasscode,
  encryptContent,
  decryptContent,
  sha256Hex,
  randomToken,
  randomId,
  randomBytes,
  b64encode,
} from "./crypto.js";
import {
  handleMcp, teachingError, structuredError, summarizeArgs, VERSIONS,
  isMutatingTool,
} from "./mcp.js";
import {
  PROVIDERS, CONTENT_TYPES, listProviders, providerForBinding, providerState,
  resolveBindings, scrubPublic, validateBindings,
} from "./providers.js";
import { hydrateOverlay, normalizeOverlay, validateOverlayEntry } from "./overlay.js";
import {
  resolveTheme, validateThemeDefinition, resolvedTokenValues,
  themePageCss, themeFragmentCss, themeEditorCatalogue,
  selectorHeadHtml, selectorSheetHtml, selectorScript, petHtml,
  BUILTIN_THEMES, BASE_TOKENS, PRIMITIVE_TYPES, COMPONENT_SLOTS,
} from "./theme.js";
import {
  PASSKEY_ALGS,
  PASSKEY_TRANSPORTS,
  b64urlEncode,
  normalizeCredential,
  verifyRegistration,
  verifyAssertion,
} from "./passkey.js";

const SESSION_COOKIE = "dg_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_DOCS_PATH = process.env.SUPPORT_DOCS_PATH ||
  new URL("../../casu/kb/dashboard-grammar-support.md", import.meta.url).pathname;
const OG_IMAGE_PATH = new URL("../assets/og.png", import.meta.url).pathname;
// vendored theme assets live under src/ so the deploy sync set
// carries them: pet.js byte-identical from ozmos343/themes,
// theme-catalogue.css + theme-boot.html extracted from the original
// dashboard (scripts/extract-theme-catalogue.js). served on grammar
// routes because /assets/* belongs to the old stack.
const PET_JS_PATH = new URL("./pet.js", import.meta.url).pathname;
const THEME_CATALOGUE_PATH = new URL("./theme-catalogue.css", import.meta.url).pathname;
const THEME_BOOT_PATH = new URL("./theme-boot.html", import.meta.url).pathname;
let themeBootCache = null;
function themeBootHtml() {
  if (themeBootCache === null) {
    try { themeBootCache = readFileSync(THEME_BOOT_PATH, "utf8"); }
    catch { themeBootCache = ""; }
  }
  return themeBootCache;
}

const BUILTIN_DOCS = `# dashboard grammar support (built-in minimal)

## tokens
two token classes, scoped to one instance: task tokens read/write tasks,
wiring tokens change dashboard wiring declaratively. mint, rotate and
revoke tokens from a logged-in session; a token value is shown once and
stored hash-only. tokens expire (default 90 days, tenant-chosen up to
365); an expired token is refused everywhere and the refusal is audited.

## passkeys
enroll a passkey from a logged-in session (builder ui), then use-passkey
on the login page signs in with it. passcode remains the fallback. a
passkey session does not unlock encrypted content yet; log in with the
passcode to decrypt.

## encryption
on encrypted instances, task title/body/notes are aes-gcm ciphertext in the
store; status, priority, due, group and timestamps are plaintext metadata.
task tokens receive ciphertext + metadata and must encrypt new content
client-side (contentCipher) using the agent copy of the instance key.

## wiring
units come from the component catalogue. bindings and settings are
declarative data only. templates can be applied, saved, exported, imported.

## mcp
initialize carries the mental map (instance/unit/component/provider/theme,
token classes, encryption boundary) + grammarVersion/themeVersion/
toolsetVersion. describe {} is the class-filtered tool index, describe
{tool} teaches one tool. mutating wiring tools accept dryRun:true
(validate + diff + warnings + resulting revision/hash + preview, applies
nothing). every applied mutation bumps the doc revision; list_revisions +
rollback (retention 50, doc+overlay only) make mistakes cheap. errors are
structured {code, message, path?, hint, docsRef?}; follow the hint.
list_audit shows own-instance calls incl. refusals and dry-runs, args as
ids/paths only.

## theme
shell.theme is a built-in (default|hub) or a versioned definition with
tenant-namespaced custom tokens/types. theme tools: get_theme, set_theme,
list_theme_tokens, define_token_type, set_token, remove_token,
set_component_binding, export_theme, import_theme, preview_theme. unknown
token/type fails loud or resolves via declared fallback with a warning;
injection (url(), braces, semicolons, markup) is rejected per type.

## error catalog
unknown-component, unknown-shape, grammar-version-unsupported,
theme-version-unsupported, validation-failed, wiring-source-unknown,
provider-not-ready, unknown-provider, unknown-unit, unknown-pane,
unknown-template, overlay-conflict, overlay-in-use,
unknown-overlay-component, theme-validation-failed, unknown-theme,
unknown-token, unknown-token-type, unknown-component-slot,
theme-value-invalid, token-scope-refused, token-expired, token-revoked,
cross-tenant-refused, key-required, decrypt-failed, import-rejected,
task-not-found, revision-not-found, unknown-tool, unknown-method,
invalid-request, invalid-argument, feed-unreachable, audit-unavailable,
internal-error. each error's hint states the fix in one line.

## public view
/view/<instanceId> is off unless the tenant opts in. it never decrypts.
`;

// ---------- grammar core adapter ----------

async function tryImport(path) {
  try {
    return await import(path);
  } catch {
    return null;
  }
}

export async function loadGrammar(injected = null) {
  if (injected) return injected;
  const [grammar, registry, render] = await Promise.all([
    tryImport("./grammar.js"),
    tryImport("./registry.js"),
    tryImport("./render.js"),
  ]);
  return {
    present: Boolean(grammar || registry || render),
    grammar: grammar || {},
    registry: registry || {},
    render: render || {},
  };
}


// real core contract (slice b): doc = {version:1, name, title, shell?,
// panes:[{id,label,units:[{id,component,binding:"tasks:group",title?,settings?}]}]}
// unit ops are pure: addUnit(doc,paneId,unit), removeUnit(doc,unitId),
// reorderUnit(doc,unitId,toIndex), setBinding(doc,unitId,bindingString),
// setSettings(doc,unitId,patch). validateGrammarDoc(doc, registryMap) throws.

export function defaultDoc() {
  return {
    version: 1,
    name: "dashboard",
    title: "dashboard",
    shell: { banner: true, search: true },
    panes: [{ id: "main", label: "main", units: [] }],
  };
}

function registryMap(core) {
  return core.registry.globalRegistry || core.registry.registry || core.registry.COMPONENTS || null;
}

function overlayMap(core, instance) {
  const global = registryMap(core);
  if (!global || !instance) return {};
  return hydrateOverlay(instance.overlay || [], instance.username, global);
}

function mergedRegistry(core, instance) {
  const global = registryMap(core);
  if (!global) return null;
  return { ...global, ...overlayMap(core, instance) };
}

function catalogueOf(core, instance = null) {
  let components = [];
  if (typeof core.registry.componentDocs === "function") {
    components = core.registry.componentDocs(mergedRegistry(core, instance) || undefined)
      .map((c) => ({ ...c, source: instance && (instance.overlay || []).some((o) => o.id === c.id) ? "overlay" : "global" }));
  } else {
    const map = registryMap(core) || {};
    components = Object.entries(map).map(([id, entry]) => {
      const { render, ...docs } = entry || {};
      return { id, ...docs };
    });
  }
  // templates ship as json docs beside src/ (slice b deliverable).
  const templates = [];
  try {
    // readdirSync imported at top
    const dir = new URL("../templates/", import.meta.url).pathname;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
      const doc = JSON.parse(readFileSync(dir + file, "utf8"));
      templates.push({ id: doc.name || file.replace(/\.json$/, ""), name: doc.title || doc.name, doc });
    }
  } catch { /* no templates dir yet */ }
  return { components, templates };
}

function unitsOf(doc) {
  if (!doc || !Array.isArray(doc.panes)) return [];
  return doc.panes.flatMap((pane) => (pane.units || []).map((u) => ({ ...u, paneId: pane.id })));
}

function validateDoc(core, doc, instance = null) {
  const fn = core.grammar.validateGrammarDoc;
  if (typeof fn !== "function") return { ok: true, errors: [] };
  try {
    fn(structuredClone(doc), mergedRegistry(core, instance) || undefined);
    return { ok: true, errors: [] };
  } catch (err) {
    return { ok: false, errors: [String(err?.message || err)] };
  }
}

function slugId(prefix) {
  return prefix + "-" + [...randomBytes(4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// bindings are declarative source-name strings. accept a string, or an
// object {source, group} / {group} from friendlier callers, normalize here.
function normalizeBinding(binding, componentId, core, instance = null) {
  if (typeof binding === "string" && binding) return binding;
  if (binding && typeof binding === "object") {
    const source = binding.source || "tasks";
    return binding.group ? source + ":" + binding.group : source + ":all";
  }
  const shape = mergedRegistry(core, instance)?.[componentId]?.dataShape;
  if (shape === "count") return "counts:open";
  if (shape === "series") return "series:week";
  if (shape === "record") return "record:focus";
  return "tasks:all";
}

function makeUnit(core, componentId, extra = {}, instance = null) {
  const settings = { ...(extra.settings || {}) };
  const title = extra.title || settings.title || componentId.replaceAll("-", " ");
  delete settings.title; // title is a unit field, not a setting, in the grammar
  const unit = {
    id: extra.id || slugId("unit"),
    component: componentId,
    binding: normalizeBinding(extra.binding, componentId, core, instance),
    title,
  };
  if (Object.keys(settings).length) unit.settings = settings;
  return unit;
}

// ---------- small helpers ----------

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function html(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

async function readBody(req) {
  const type = req.headers.get("content-type") || "";
  const text = await req.text();
  if (!text) return {};
  if (type.includes("application/json")) {
    try { return JSON.parse(text); } catch { return {}; }
  }
  if (type.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try { return JSON.parse(text); } catch { return { text }; }
}

function cookieValue(req, name) {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

const STATUS_MARK = { open: "○ open", doing: "◐ doing", done: "● done", blocked: "■ blocked" };
const PRIORITY_MARK = { high: "▲ high", normal: "● normal", low: "▽ low" };

// ---------- app ----------

export async function createApp({ store = new Store(), docsPath = DEFAULT_DOCS_PATH, grammar = null, rpId = null, origin = null, env = process.env, fetchImpl = fetch } = {}) {
  const core = await loadGrammar(grammar);
  const sessions = new Map(); // id -> {instanceId, instanceKeyRaw, expiresAt}
  const loginFails = new Map(); // username -> {count, until}
  const challenges = new Map(); // challenge -> {purpose, instanceId, sessionId, expiresAt}
  const CHALLENGE_TTL_MS = 5 * 60 * 1000;

  // per-host rp: the property host is the rp id. a configured rp id is
  // honored only as a registrable suffix of the request host. origin
  // allowlist is our own origin (configured, else the request's).
  // behind caddy the app sees http on loopback; the public scheme/host
  // arrive as x-forwarded-proto / x-forwarded-host. Secure cookies, og
  // urls, and passkey origin/rp all derive from the forwarded values
  // (configured origin/rpId still win when set).
  function forwarded(req, url) {
    const proto = (req?.headers.get("x-forwarded-proto") || "").split(",")[0].trim()
      || url.protocol.replace(":", "");
    const host = (req?.headers.get("x-forwarded-host") || "").split(",")[0].trim()
      || req?.headers.get("host") || url.host;
    return { proto, host, hostname: host.split(":")[0],
      origin: `${proto}://${host}` };
  }
  function rpIdFor(url, req = null) {
    const hostname = req ? forwarded(req, url).hostname : url.hostname;
    if (rpId && (hostname === rpId || hostname.endsWith("." + rpId))) return rpId;
    return hostname;
  }
  function originFor(url, req = null) {
    return origin || (req ? forwarded(req, url).origin : url.origin);
  }
  function issueChallenge({ purpose, instanceId = null, sessionId = null }) {
    const now = Date.now();
    for (const [key, entry] of challenges) if (entry.expiresAt <= now) challenges.delete(key);
    const challenge = b64urlEncode(randomBytes(32));
    challenges.set(challenge, { purpose, instanceId, sessionId, expiresAt: now + CHALLENGE_TTL_MS });
    return challenge;
  }
  // single-use: the challenge is consumed whether verification then passes
  // or fails, so a captured ceremony can never be replayed.
  function consumeChallenge(challenge, purpose) {
    const entry = challenges.get(challenge);
    if (!entry) return null;
    challenges.delete(challenge);
    if (entry.purpose !== purpose || entry.expiresAt <= Date.now()) return null;
    return entry;
  }
  function challengeOf(credential) {
    try {
      return JSON.parse(new TextDecoder().decode(credential.clientDataJSON)).challenge || null;
    } catch { return null; }
  }
  function makeSession(instance, instanceKeyRaw) {
    const sessionId = randomId("sess_");
    sessions.set(sessionId, {
      instanceId: instance.id,
      instanceKeyRaw,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    return sessionId;
  }
  function sessionCookie(url, sessionId, req = null) {
    const secure = originFor(url, req).startsWith("https://") ? "; Secure" : "";
    return `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax${secure}`;
  }

  function readDocs() {
    if (docsPath && existsSync(docsPath)) {
      return { source: docsPath, text: readFileSync(docsPath, "utf8") };
    }
    return { source: "built-in", text: BUILTIN_DOCS };
  }

  async function resolveActor(req) {
    const auth = req.headers.get("authorization") || "";
    if (auth.toLowerCase().startsWith("bearer ")) {
      const hash = await sha256Hex(auth.slice(7).trim());
      const found = store.findTokenByHash(hash);
      if (!found) return null;
      if (isTokenExpired(found.token)) {
        // refused everywhere (guard), audited once per token so a retrying
        // agent cannot flood the tenant's audit log.
        if (!found.token.expiredAuditedAt) {
          found.token.expiredAuditedAt = new Date().toISOString();
          audit(found.instance, `token:${found.token.class}`, "token.expired", {
            tokenId: found.token.id, class: found.token.class, expiresAt: found.token.expiresAt,
          });
          store.save();
        }
        return { kind: "token", expired: true, instance: found.instance, token: found.token, tokenClass: found.token.class };
      }
      return { kind: "token", instance: found.instance, token: found.token, tokenClass: found.token.class };
    }
    const sessionId = cookieValue(req, SESSION_COOKIE);
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session && session.expiresAt > Date.now()) {
        const instance = store.getInstance(session.instanceId);
        if (instance) return { kind: "session", instance, session, sessionId };
      }
      sessions.delete(sessionId);
    }
    return null;
  }

  // session can do everything; a token only its class. naming a different
  // instance than the actor's bound instance is always refused.
  function guard(actor, { classes = null, namedInstanceId = null } = {}) {
    if (!actor) return json({ error: "login required" }, 401);
    if (actor.expired) return json({ error: "token expired" }, 401);
    if (namedInstanceId && namedInstanceId !== actor.instance.id) {
      return json({ error: "cross-tenant access refused" }, 403);
    }
    if (actor.kind === "token" && classes && !classes.includes(actor.tokenClass)) {
      return json({ error: `this route requires a ${classes.join(" or ")} token` }, 403);
    }
    if (actor.kind === "token" && classes === null) {
      return json({ error: "session required" }, 403);
    }
    return null;
  }

  function actorName(actor) {
    return actor.kind === "session" ? "session" : `token:${actor.tokenClass}`;
  }

  // dry-run suppression: while a mutating op runs as a dry-run, its
  // internal record() calls must neither audit a phantom success nor save
  // the candidate state. wiring/theme ops are synchronous, so this window
  // never spans an await another request could interleave with.
  let suppressRecord = false;
  function record(actor, action, detail = {}) {
    if (suppressRecord) return;
    audit(actor.instance, actorName(actor), action, detail);
    store.save();
  }

  // ----- tasks -----

  async function presentTask(instance, row, { decryptKey = null, includeCipher = true } = {}) {
    const base = {
      id: row.id,
      status: row.status,
      priority: row.priority,
      due: row.due,
      group: row.group,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      encrypted: instance.encrypted,
    };
    if (!instance.encrypted) return { ...base, content: row.content || { title: "", body: "", notes: "" } };
    if (decryptKey && row.contentCipher) {
      try {
        return { ...base, content: await decryptContent(decryptKey, row.contentCipher) };
      } catch {
        return { ...base, content: null, decryptError: "could not decrypt with session key" };
      }
    }
    return includeCipher ? { ...base, contentCipher: row.contentCipher } : base;
  }

  function metadataOf(input, existing = {}) {
    return {
      status: input.status ?? existing.status ?? "open",
      priority: input.priority ?? existing.priority ?? "normal",
      due: input.due ?? existing.due ?? null,
      group: input.group ?? existing.group ?? null,
    };
  }

  // plaintext content is accepted only where a key is legitimately present:
  // an unencrypted instance, or a session holding the unwrapped key in memory.
  // token callers on encrypted instances send contentCipher instead.
  async function contentForWrite(actor, input) {
    const instance = actor.instance;
    if (input.contentCipher) {
      if (!instance.encrypted) throw new Error("contentCipher sent to an unencrypted instance");
      const { alg, iv, ct } = input.contentCipher;
      if (!iv || !ct) throw new Error("contentCipher needs iv and ct");
      return { contentCipher: { alg: alg || "aes-gcm-256", iv, ct } };
    }
    const content = {
      title: input.title ?? input.content?.title ?? "",
      body: input.body ?? input.content?.body ?? "",
      notes: input.notes ?? input.content?.notes ?? "",
    };
    if (!instance.encrypted) return { content };
    const key = actor.kind === "session" ? actor.session.instanceKeyRaw : null;
    if (!key) {
      throw new Error("encrypted instance: send contentCipher (encrypt client-side with the agent key copy); plaintext content is not accepted from tokens");
    }
    return { contentCipher: await encryptContent(key, content) };
  }

  async function createTask(actor, input) {
    const instance = actor.instance;
    const row = {
      id: randomId("task_"),
      ...metadataOf(input),
      ...(await contentForWrite(actor, input)),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    instance.tasks.push(row);
    record(actor, "task.create", { taskId: row.id, status: row.status, group: row.group });
    const key = actor.kind === "session" ? actor.session.instanceKeyRaw : null;
    return presentTask(instance, row, { decryptKey: key });
  }

  function filterTasks(instance, filter = {}) {
    return instance.tasks.filter((row) => {
      if (filter.status && row.status !== filter.status) return false;
      if (filter.priority && row.priority !== filter.priority) return false;
      if (filter.group && row.group !== filter.group) return false;
      if (filter.dueBefore && (!row.due || row.due > filter.dueBefore)) return false;
      if (filter.dueAfter && (!row.due || row.due < filter.dueAfter)) return false;
      return true;
    });
  }

  async function listTasks(actor, filter = {}) {
    const key = actor.kind === "session" ? actor.session.instanceKeyRaw : null;
    return Promise.all(filterTasks(actor.instance, filter).map((row) =>
      presentTask(actor.instance, row, { decryptKey: key })));
  }

  async function updateTask(actor, id, input) {
    const instance = actor.instance;
    const row = instance.tasks.find((t) => t.id === id);
    if (!row) throw new Error(`no such task: ${id}`);
    Object.assign(row, metadataOf(input, row));
    const touchesContent = ["title", "body", "notes", "content", "contentCipher"].some((k) => k in input);
    if (touchesContent) {
      // partial plaintext edits merge with current content when we can read it.
      if (!input.contentCipher && actor.kind === "session" && instance.encrypted && row.contentCipher) {
        const current = await decryptContent(actor.session.instanceKeyRaw, row.contentCipher);
        input = { ...current, ...input };
      } else if (!input.contentCipher && !instance.encrypted) {
        input = { ...(row.content || {}), ...input };
      }
      const written = await contentForWrite(actor, input);
      delete row.content;
      delete row.contentCipher;
      Object.assign(row, written);
    }
    row.updatedAt = new Date().toISOString();
    record(actor, "task.update", { taskId: row.id, status: row.status });
    const key = actor.kind === "session" ? actor.session.instanceKeyRaw : null;
    return presentTask(instance, row, { decryptKey: key });
  }

  // ----- wiring ops (shared by rest + mcp) -----

  function setDoc(actor, doc, action) {
    ensureDoc(actor);
    ensureRevisions(actor.instance, actorName(actor));
    const check = validateDoc(core, doc, actor.instance);
    if (!check.ok) throw new Error(`invalid grammar doc: ${check.errors.join("; ")}`);
    // provider binding validation: add_unit/set_binding/import all land
    // here; a binding whose provider is not ready fails loud naming the
    // provider + state (degraded is allowed, renders stale-marked).
    validateBindings(actor.instance, doc, env);
    const beforeHash = docHash(actor.instance.grammarDoc, actor.instance.overlay || []);
    actor.instance.grammarDoc = doc;
    const afterHash = docHash(doc, actor.instance.overlay || []);
    if (afterHash !== beforeHash) commitRevision(actor.instance, actorName(actor), action);
    const rev = currentRevision(actor.instance);
    record(actor, action, { unitCount: unitsOf(doc).length, revision: rev.revision, hash: rev.hash });
    return doc;
  }

  // ensure a stored doc is in grammar shape (older/empty stores get a blank doc)
  function ensureDoc(actor) {
    const doc = actor.instance.grammarDoc;
    if (!doc || !Array.isArray(doc.panes)) actor.instance.grammarDoc = defaultDoc();
    return actor.instance.grammarDoc;
  }

  function revisionOf(actor) {
    ensureDoc(actor);
    return currentRevision(actor.instance);
  }

  // ----- dry-run / diff / preview machinery -----
  // every mutating wiring/theme tool runs through mutate(): snapshot
  // doc+overlay+savedTemplates+revisions, run the exact same op the
  // builder/rest path runs, diff before/after, then either keep it
  // (apply: revision already bumped by setDoc or bumped here for
  // overlay/rollback) or restore the snapshot untouched (dryRun).
  // failure restores too: mutations are all-or-nothing.

  function snapshotState(actor) {
    return {
      doc: structuredClone(ensureDoc(actor)),
      overlay: structuredClone(actor.instance.overlay || []),
      savedTemplates: structuredClone(actor.instance.savedTemplates || []),
      revisions: structuredClone(actor.instance.revisions || null),
      auditLength: actor.instance.audit.length,
    };
  }
  function restoreState(actor, snap) {
    actor.instance.grammarDoc = structuredClone(snap.doc);
    actor.instance.overlay = structuredClone(snap.overlay);
    actor.instance.savedTemplates = structuredClone(snap.savedTemplates);
    actor.instance.revisions = structuredClone(snap.revisions);
    actor.instance.audit.length = snap.auditLength;
  }
  function stateOf(actor) {
    return {
      doc: structuredClone(ensureDoc(actor)),
      overlay: structuredClone(actor.instance.overlay || []),
      savedTemplates: structuredClone(actor.instance.savedTemplates || []),
    };
  }

  function unitMap(doc) {
    const map = new Map();
    for (const pane of doc?.panes || []) {
      (pane.units || []).forEach((unit, index) =>
        map.set(unit.id, { paneId: pane.id, index, unit }));
    }
    return map;
  }
  function themeChanges(beforeTheme, afterTheme) {
    if (JSON.stringify(beforeTheme ?? null) === JSON.stringify(afterTheme ?? null)) return [];
    const changes = [];
    let b = null, a = null;
    try { b = resolveTheme(beforeTheme ?? "default").definition; } catch { /* fall through */ }
    try { a = resolveTheme(afterTheme ?? "default").definition; } catch { /* fall through */ }
    if (!b || !a) return ["theme"];
    for (const key of ["version", "name", "title", "structure"]) {
      if (JSON.stringify(b[key] ?? null) !== JSON.stringify(a[key] ?? null)) changes.push(key);
    }
    for (const section of ["tokens", "tokenTypes"]) {
      const keys = new Set([...Object.keys(b[section] || {}), ...Object.keys(a[section] || {})]);
      for (const key of [...keys].sort()) {
        if (JSON.stringify(b[section]?.[key] ?? null) !== JSON.stringify(a[section]?.[key] ?? null)) {
          changes.push(`${section}.${key}`);
        }
      }
    }
    const slots = new Set([...Object.keys(b.components || {}), ...Object.keys(a.components || {})]);
    for (const slot of [...slots].sort()) {
      const props = new Set([...Object.keys(b.components?.[slot] || {}), ...Object.keys(a.components?.[slot] || {})]);
      for (const prop of [...props].sort()) {
        if (JSON.stringify(b.components?.[slot]?.[prop] ?? null) !==
            JSON.stringify(a.components?.[slot]?.[prop] ?? null)) {
          changes.push(`components.${slot}.${prop}`);
        }
      }
    }
    for (const key of ["typography", "layout", "chrome"]) {
      if (JSON.stringify(b[key] ?? null) !== JSON.stringify(a[key] ?? null)) changes.push(key);
    }
    // wholesale theme switches change every token; collapse long runs
    const tokenChanges = changes.filter((c) => c.startsWith("tokens."));
    const collapsed = tokenChanges.length > 8
      ? [...changes.filter((c) => !c.startsWith("tokens.")), `tokens (${tokenChanges.length} changed)`]
      : changes;
    return collapsed.length ? collapsed : ["theme"];
  }
  function diffStates(before, after) {
    const bUnits = unitMap(before.doc);
    const aUnits = unitMap(after.doc);
    const unitsAdded = [...aUnits.keys()].filter((id) => !bUnits.has(id));
    const unitsRemoved = [...bUnits.keys()].filter((id) => !aUnits.has(id));
    const unitsMoved = [];
    const bindingChanges = [];
    const settingsChanges = [];
    const componentChanges = [];
    for (const [id, a] of aUnits) {
      const b = bUnits.get(id);
      if (!b) continue;
      if (b.paneId !== a.paneId || b.index !== a.index) {
        unitsMoved.push({ unitId: id, fromPane: b.paneId, toPane: a.paneId, from: b.index, to: a.index });
      }
      if (b.unit.binding !== a.unit.binding) {
        bindingChanges.push({ unitId: id, from: b.unit.binding ?? null, to: a.unit.binding ?? null });
      }
      if (b.unit.component !== a.unit.component) {
        componentChanges.push({ unitId: id, from: b.unit.component, to: a.unit.component });
      }
      const bSettings = b.unit.settings || {};
      const aSettings = a.unit.settings || {};
      const keys = [...new Set([...Object.keys(bSettings), ...Object.keys(aSettings)])]
        .filter((k) => JSON.stringify(bSettings[k] ?? null) !== JSON.stringify(aSettings[k] ?? null))
        .sort();
      if (keys.length || b.unit.title !== a.unit.title) {
        settingsChanges.push({ unitId: id, keys, ...(b.unit.title !== a.unit.title
          ? { titleFrom: b.unit.title ?? null, titleTo: a.unit.title ?? null } : {}) });
      }
    }
    const bPanes = new Set((before.doc.panes || []).map((p) => p.id));
    const aPanes = new Set((after.doc.panes || []).map((p) => p.id));
    const bOverlay = new Set((before.overlay || []).map((o) => o.id));
    const aOverlay = new Set((after.overlay || []).map((o) => o.id));
    const bTemplates = new Set((before.savedTemplates || []).map((t) => t.id));
    const templatesAdded = (after.savedTemplates || [])
      .filter((t) => !bTemplates.has(t.id)).map((t) => ({ id: t.id, name: t.name }));
    const diff = {
      unitsAdded, unitsRemoved, unitsMoved, bindingChanges, settingsChanges,
      componentChanges,
      panesAdded: [...aPanes].filter((id) => !bPanes.has(id)),
      panesRemoved: [...bPanes].filter((id) => !aPanes.has(id)),
      overlayAdded: [...aOverlay].filter((id) => !bOverlay.has(id)),
      overlayRemoved: [...bOverlay].filter((id) => !aOverlay.has(id)),
      themeChanges: themeChanges(before.doc.shell?.theme, after.doc.shell?.theme),
      templatesAdded,
    };
    if (before.doc.name !== after.doc.name || before.doc.title !== after.doc.title) {
      diff.docChanges = { nameFrom: before.doc.name, nameTo: after.doc.name,
        titleFrom: before.doc.title, titleTo: after.doc.title };
    }
    diff.summary = [
      ...unitsAdded.map((id) => `unit added: ${id}`),
      ...unitsRemoved.map((id) => `unit removed: ${id}`),
      ...unitsMoved.map((m) => `unit moved: ${m.unitId} ${m.fromPane}[${m.from}] -> ${m.toPane}[${m.to}]`),
      ...bindingChanges.map((c) => `binding: ${c.unitId} ${c.from} -> ${c.to}`),
      ...settingsChanges.map((c) => `settings: ${c.unitId} (${c.keys.join(", ") || "title"})`),
      ...diff.overlayAdded.map((id) => `overlay added: ${id}`),
      ...diff.overlayRemoved.map((id) => `overlay removed: ${id}`),
      ...diff.themeChanges.map((c) => `theme: ${c}`),
      ...templatesAdded.map((t) => `template saved: ${t.name}`),
    ];
    return diff;
  }
  function diffIsEmpty(diff) {
    return !diff.summary.length && !diff.docChanges &&
      !diff.panesAdded.length && !diff.panesRemoved.length;
  }

  // preview fragment: render the candidate doc with metadata-only task
  // rows, so a wiring caller never sees task content in a preview.
  async function previewFragment(actor, doc, overlay) {
    const fn = core.render.renderDashboard || core.grammar.renderDashboard;
    if (typeof fn !== "function") return { error: "renderer unavailable" };
    try {
      const fake = { ...actor.instance, grammarDoc: doc, overlay };
      const metadataTasks = actor.instance.tasks.map((row) => ({
        id: row.id, status: row.status, priority: row.priority,
        due: row.due, group: row.group,
        createdAt: row.createdAt, updatedAt: row.updatedAt, content: null,
      }));
      const data = dataByBinding(fake, metadataTasks);
      const htmlFragment = await fn(structuredClone(doc), data, overlayMap(core, fake));
      const limit = 20000;
      return {
        html: String(htmlFragment).slice(0, limit),
        truncated: String(htmlFragment).length > limit,
        note: "rendered with metadata-only task rows; content is never shown to wiring callers",
      };
    } catch (err) {
      return { error: String(err?.message || err) };
    }
  }

  async function mutate(actor, toolName, args, fn) {
    const dryRun = Boolean(args?.dryRun);
    ensureRevisions(actor.instance, actorName(actor));
    const before = snapshotState(actor);
    const beforeRev = currentRevision(actor.instance);
    let result;
    try {
      if (dryRun) suppressRecord = true;
      result = await fn(args || {});
    } catch (err) {
      restoreState(actor, before);
      if (!dryRun) store.save();
      throw err;
    } finally {
      suppressRecord = false;
    }
    const candidate = stateOf(actor);
    const candidateHash = docHash(candidate.doc, candidate.overlay);
    const diff = diffStates(
      { doc: before.doc, overlay: before.overlay, savedTemplates: before.savedTemplates },
      candidate);
    const warnings = [...new Set([
      ...(Array.isArray(result?.warnings) ? result.warnings : []),
      ...(() => {
        try { return resolveTheme(candidate.doc.shell?.theme).warnings; }
        catch { return []; }
      })(),
      ...(diffIsEmpty(diff) ? ["no change: the resulting doc is identical to the current one"] : []),
      ...(dryRun && toolName === "add_unit" && !args?.id
        ? ["unit id is generated at apply; pass id to pin the same id across dryRun and apply"] : []),
    ])];
    const wantPreview = dryRun ? args?.preview !== false : Boolean(args?.preview);
    const preview = wantPreview
      ? await previewFragment(actor, candidate.doc, candidate.overlay)
      : undefined;
    if (dryRun) {
      restoreState(actor, before);
      const changed = candidateHash !== beforeRev.hash || diff.templatesAdded.length > 0;
      return {
        ...result, dryRun: true, applied: false,
        revision: changed ? beforeRev.revision + 1 : beforeRev.revision,
        resultingRevision: changed ? beforeRev.revision + 1 : beforeRev.revision,
        hash: candidateHash, resultingHash: candidateHash,
        currentRevision: beforeRev.revision, currentHash: beforeRev.hash,
        diff, warnings, ...(preview ? { preview } : {}),
      };
    }
    // overlay/rollback mutations bypass setDoc; bump here when the doc
    // hash moved and setDoc did not already. rollback always lands as a
    // new revision, even onto an identical doc.
    const revNow = currentRevision(actor.instance);
    if ((candidateHash !== beforeRev.hash && revNow.revision === beforeRev.revision) ||
        (toolName === "rollback" && revNow.revision === beforeRev.revision)) {
      commitRevision(actor.instance, actorName(actor), toolName);
      store.save();
    }
    const rev = currentRevision(actor.instance);
    return {
      ...result, dryRun: false, applied: true,
      revision: rev.revision, hash: rev.hash,
      diff, warnings, ...(preview ? { preview } : {}),
    };
  }

  // wrap a raw ops map: mutating tools go through mutate(), reads pass.
  function wrapOps(actor, raw) {
    const wrapped = {};
    for (const [name, fn] of Object.entries(raw)) {
      wrapped[name] = isMutatingTool(name)
        ? (args) => mutate(actor, name, args || {}, fn)
        : fn;
    }
    return wrapped;
  }

  const EXAMPLE_BINDING = {
    "list-of-records": "tasks:needs-you", count: "counts:open",
    series: "series:week", record: "record:focus",
  };
  const TEMPLATE_PURPOSE = {
    blank: "empty dashboard: one pane, no units — build from scratch",
    minimal: "one needs-you task list; the smallest useful dashboard",
    projects: "project catalogue with active count and needs-you list",
    sections: "section-shaped starting point: streak, check-ins, grouped lists, projects, digest",
    today: "today-shaped dashboard: needs-you, open count, and the day's sections",
  };
  function unitSummary(doc) {
    const units = unitsOf(doc);
    return {
      unitCount: units.length,
      panes: (doc?.panes || []).map((p) => ({
        id: p.id, label: p.label,
        units: (p.units || []).map((u) => ({ id: u.id, component: u.component, binding: u.binding })),
      })),
      components: [...new Set(units.map((u) => u.component))],
    };
  }
  function providerInfo(actor, binding) {
    const provider = providerForBinding(binding, "authed");
    if (!provider) return null;
    const state = providerState(actor.instance, provider.id, env);
    return { id: provider.id, state: state.state, scope: provider.scope, authClass: provider.authClass };
  }
  function enrichUnit(actor, unit) {
    const contentType = CONTENT_TYPES[unit.binding]
      ? { id: unit.binding, shape: CONTENT_TYPES[unit.binding].shape, scope: CONTENT_TYPES[unit.binding].scope }
      : { id: unit.binding, local: true };
    return { ...unit, contentType, provider: providerInfo(actor, unit.binding) };
  }
  function providersForMcp(actor) {
    return listProviders(actor.instance, env).map((p) => ({
      ...p,
      instance: {
        ...p.instance,
        // credential ref kind only over mcp; the ref itself stays server-side
        credentialRef: undefined,
        credentialRefKind: p.instance.credentialRef?.kind || null,
      },
    }));
  }

  const rawWiringOps = (actor) => ({
    list_components: async () => ({
      components: catalogueOf(core, actor.instance).components.map((c) => {
        const settingsSchema = c.settings || {};
        const exampleSettings = {};
        for (const [key, schema] of Object.entries(settingsSchema)) {
          if (schema && schema.default !== undefined &&
              ["string", "number", "boolean"].includes(typeof schema.default)) {
            exampleSettings[key] = schema.default;
          }
        }
        const exampleBinding = EXAMPLE_BINDING[c.dataShape] || "tasks:all";
        return {
          ...c,
          purpose: c.purpose || `${c.id} component`,
          settingsSchema,
          exampleBinding,
          exampleUnit: { componentId: c.id, binding: exampleBinding, settings: exampleSettings },
        };
      }),
      overlay: actor.instance.overlay || [],
      corePresent: core.present,
      ...revisionOf(actor),
    }),
    list_templates: async () => ({
      templates: [
        ...catalogueOf(core).templates.map(({ id, name, doc }) => ({
          id, name, source: "catalogue",
          purpose: TEMPLATE_PURPOSE[id] || `${name} template`,
          unitSummary: unitSummary(doc),
        })),
        ...(actor.instance.savedTemplates || []).map((t) => ({
          id: t.id, name: t.name, source: "saved",
          purpose: "saved from this instance's dashboard",
          unitSummary: unitSummary(t.doc),
        })),
      ],
      corePresent: core.present,
      ...revisionOf(actor),
    }),
    list_units: async () => {
      const doc = ensureDoc(actor);
      return {
        units: unitsOf(doc).map((u) => enrichUnit(actor, u)),
        panes: doc.panes.map((p) => ({ id: p.id, label: p.label, unitIds: (p.units || []).map((u) => u.id) })),
        ...revisionOf(actor),
        ...VERSIONS,
      };
    },
    add_unit: async (args) => {
      const componentId = args.componentId || args.component || args.type;
      if (!componentId) throw new Error("componentId is required");
      const doc = ensureDoc(actor);
      const paneId = args.paneId || doc.panes[0]?.id;
      const unit = makeUnit(core, componentId, args, actor.instance);
      let next;
      if (typeof core.grammar.addUnit === "function") {
        next = core.grammar.addUnit(doc, paneId, unit, args.index);
      } else {
        next = structuredClone(doc);
        const pane = next.panes.find((p) => p.id === paneId) || next.panes[0];
        pane.units.push(unit);
      }
      setDoc(actor, next, "unit.add");
      return { unit, units: unitsOf(next) };
    },
    remove_unit: async ({ unitId }) => {
      const doc = ensureDoc(actor);
      let next;
      if (typeof core.grammar.removeUnit === "function") {
        next = core.grammar.removeUnit(doc, unitId);
      } else {
        next = structuredClone(doc);
        for (const pane of next.panes) pane.units = pane.units.filter((u) => u.id !== unitId);
      }
      setDoc(actor, next, "unit.remove");
      return { units: unitsOf(next) };
    },
    reorder_unit: async (args) => {
      let doc = ensureDoc(actor);
      if (Array.isArray(args.order)) {
        // apply the requested order within each pane via the core op
        for (const pane of doc.panes) {
          const desired = args.order.filter((id) => pane.units.some((u) => u.id === id));
          desired.forEach((unitId, index) => {
            doc = typeof core.grammar.reorderUnit === "function"
              ? core.grammar.reorderUnit(doc, unitId, index)
              : doc;
          });
          if (typeof core.grammar.reorderUnit !== "function") {
            const byId = new Map(pane.units.map((u) => [u.id, u]));
            const target = doc.panes.find((p) => p.id === pane.id);
            target.units = desired.map((id) => byId.get(id))
              .concat(pane.units.filter((u) => !desired.includes(u.id)));
          }
        }
      } else if (args.unitId) {
        if (typeof core.grammar.reorderUnit !== "function") throw new Error("grammar core reorderUnit is not available yet");
        doc = core.grammar.reorderUnit(doc, args.unitId, args.toIndex ?? 0);
      } else {
        throw new Error("order (array of unit ids) or unitId + toIndex is required");
      }
      setDoc(actor, doc, "unit.reorder");
      return { units: unitsOf(doc) };
    },
    set_binding: async ({ unitId, binding }) => {
      const doc = ensureDoc(actor);
      const unit = unitsOf(doc).find((u) => u.id === unitId);
      if (!unit) throw new Error("no such unit: " + unitId);
      const bindingString = normalizeBinding(binding, unit.component, core, actor.instance);
      let next;
      if (typeof core.grammar.setBinding === "function") {
        next = core.grammar.setBinding(doc, unitId, bindingString);
      } else {
        next = structuredClone(doc);
        for (const pane of next.panes) for (const u of pane.units) if (u.id === unitId) u.binding = bindingString;
      }
      setDoc(actor, next, "unit.set_binding");
      return { units: unitsOf(next) };
    },
    set_settings: async ({ unitId, settings }) => {
      const doc = ensureDoc(actor);
      const unit = unitsOf(doc).find((u) => u.id === unitId);
      if (!unit) throw new Error("no such unit: " + unitId);
      // builder/mcp send the full settings object; core setSettings is a
      // patch, so null out removed keys to make it a replace.
      const patch = { ...(settings || {}) };
      for (const key of Object.keys(unit.settings || {})) {
        if (!(key in patch)) patch[key] = null;
      }
      let next;
      if (typeof core.grammar.setSettings === "function") {
        next = core.grammar.setSettings(doc, unitId, patch);
      } else {
        next = structuredClone(doc);
        for (const pane of next.panes) for (const u of pane.units) if (u.id === unitId) u.settings = settings;
      }
      setDoc(actor, next, "unit.set_settings");
      return { units: unitsOf(next) };
    },
    apply_template: async ({ templateId }) => {
      const saved = (actor.instance.savedTemplates || []).find((t) => t.id === templateId || t.name === templateId);
      const catalogueTemplate = catalogueOf(core, actor.instance).templates.find((t) => t.id === templateId);
      const templateDoc = saved?.doc || catalogueTemplate?.doc;
      if (!templateDoc) throw new Error("no such template: " + templateId);
      // a saved template carries the overlay it was saved with; merge it
      // in (same-tenant namespace enforced) before validating the doc.
      const priorOverlay = actor.instance.overlay || [];
      if (saved?.overlay?.length) {
        const merged = [...priorOverlay];
        for (const entry of normalizeOverlay(saved.overlay, actor.instance.username, registryMap(core))) {
          const existing = merged.find((o) => o.id === entry.id);
          if (existing && JSON.stringify(existing) !== JSON.stringify(entry))
            throw new Error(`template overlay component "${entry.id}" conflicts with this instance's definition`);
          if (!existing) merged.push(entry);
        }
        actor.instance.overlay = merged;
      }
      try {
        let doc;
        if (typeof core.grammar.instantiateTemplate === "function") {
          doc = core.grammar.instantiateTemplate(structuredClone(templateDoc),
            { registry: mergedRegistry(core, actor.instance) || undefined });
        } else {
          doc = structuredClone(templateDoc);
        }
        setDoc(actor, doc, "template.apply");
        return { applied: templateId, units: unitsOf(doc), overlay: actor.instance.overlay || [] };
      } catch (err) {
        actor.instance.overlay = priorOverlay; // failed apply changes nothing
        throw err;
      }
    },
    save_template: async ({ name }) => {
      if (!name) throw new Error("name is required");
      actor.instance.savedTemplates = actor.instance.savedTemplates || [];
      const entry = {
        id: randomId("tpl_"),
        name: String(name),
        doc: structuredClone(ensureDoc(actor)),
        overlay: structuredClone(actor.instance.overlay || []),
        createdAt: new Date().toISOString(),
      };
      actor.instance.savedTemplates.push(entry);
      record(actor, "template.save", { name: entry.name });
      return { id: entry.id, name: entry.name };
    },
    export_dashboard: async () => {
      const doc = ensureDoc(actor);
      const overlay = structuredClone(actor.instance.overlay || []);
      const exported = typeof core.grammar.exportDoc === "function"
        ? core.grammar.exportDoc(structuredClone(doc), mergedRegistry(core, actor.instance) || undefined)
        : JSON.stringify(doc, null, 2);
      return { export: exported, overlay, ...VERSIONS, ...revisionOf(actor) };
    },
    import_dashboard: async (args) => {
      // accepts {doc|text|export, overlay?} or an exported bundle
      // {export, overlay} / {doc, overlay}. all-or-nothing: overlay and
      // doc validate together before either is stored.
      let raw = args.text ?? args.doc ?? args.export;
      let overlayInput = args.overlay;
      // version gate: an export bundle naming a newer grammar/theme major
      // fails loud naming both versions, never a silent partial import.
      const bundle = (raw && typeof raw === "object" && !raw.panes) ? raw : args;
      if (Number(bundle.grammarVersion) > VERSIONS.grammarVersion) {
        throw teachingError("grammar-version-unsupported",
          `import carries grammarVersion ${bundle.grammarVersion}; this instance speaks grammar version ${VERSIONS.grammarVersion}`);
      }
      if (Number(bundle.themeVersion) > VERSIONS.themeVersion) {
        throw teachingError("theme-version-unsupported",
          `import carries themeVersion ${bundle.themeVersion}; this instance speaks theme version ${VERSIONS.themeVersion}`);
      }
      if (raw && typeof raw === "object" && !raw.panes && (raw.doc || raw.export)) {
        overlayInput = overlayInput ?? raw.overlay;
        raw = raw.doc ?? raw.export;
      }
      if (raw === undefined || raw === null) throw new Error("doc or text is required");
      const priorOverlay = actor.instance.overlay || [];
      if (overlayInput !== undefined) {
        actor.instance.overlay = normalizeOverlay(overlayInput, actor.instance.username, registryMap(core));
      }
      try {
        let doc;
        if (typeof core.grammar.importDoc === "function") {
          doc = core.grammar.importDoc(raw, mergedRegistry(core, actor.instance) || undefined);
        } else {
          doc = typeof raw === "string" ? JSON.parse(raw) : raw;
        }
        setDoc(actor, doc, "dashboard.import");
        return { units: unitsOf(doc), overlay: actor.instance.overlay || [] };
      } catch (err) {
        actor.instance.overlay = priorOverlay; // failed import changes nothing
        throw err;
      }
    },
    list_overlay: async () => ({ overlay: actor.instance.overlay || [], ...revisionOf(actor) }),
    add_overlay_component: async (args) => {
      const entry = validateOverlayEntry(args.component || args, actor.instance.username, registryMap(core));
      const existing = (actor.instance.overlay || []).find((o) => o.id === entry.id);
      if (existing) throw new Error(`overlay component "${entry.id}" already exists on this instance; remove it first to redefine it`);
      actor.instance.overlay = [...(actor.instance.overlay || []), entry];
      record(actor, "overlay.add", { componentId: entry.id, delegate: entry.delegate });
      return { component: entry, overlay: actor.instance.overlay };
    },
    remove_overlay_component: async ({ componentId, id }) => {
      const target = componentId || id;
      if (!target) throw new Error("componentId is required");
      const inUse = unitsOf(ensureDoc(actor)).filter((u) => u.component === target).map((u) => u.id);
      if (inUse.length)
        throw new Error(`overlay component "${target}" is in use by unit(s) ${inUse.join(", ")}; remove those units first`);
      const before = (actor.instance.overlay || []).length;
      actor.instance.overlay = (actor.instance.overlay || []).filter((o) => o.id !== target);
      if (actor.instance.overlay.length === before) throw new Error("no such overlay component: " + target);
      record(actor, "overlay.remove", { componentId: target });
      return { overlay: actor.instance.overlay };
    },
    describe_provider: async (args) => {
      const providerId = args.providerId || args.id;
      if (!providerId) throw new Error("providerId is required");
      const provider = PROVIDERS[providerId];
      if (!provider) throw new Error(`unknown provider "${providerId}"`);
      const state = providerState(actor.instance, providerId, env);
      const produces = provider.produces.map((binding) => CONTENT_TYPES[binding]
        ? { binding, shape: CONTENT_TYPES[binding].shape, scope: CONTENT_TYPES[binding].scope, fields: CONTENT_TYPES[binding].fields }
        : { binding, pattern: true, note: "local binding family; group is the suffix, e.g. tasks:needs-you" });
      const setup = state.state === "ready"
        ? "ready: units may bind to its content types"
        : state.state === "degraded"
          ? "degraded: bindings allowed, data renders stale-marked; tenant checks the provider in the builder (providers)"
          : `tenant sets up provider "${providerId}" in the builder (providers) with a credential ref (server-env/oauth/vault/passkey ceremony); no tool accepts usernames, passwords, or raw secrets`;
      return {
        provider: {
          id: provider.id, produces, paramsSchema: provider.paramsSchema,
          authClass: provider.authClass, scope: provider.scope,
          ttlMs: provider.ttlMs, failure: provider.failure,
          provenance: provider.provenance, setup,
          instance: {
            state: state.state,
            credentialRefKind: state.credentialRef?.kind || null,
            consentScope: state.consentScope,
            health: state.health,
            cacheWatermark: state.cacheWatermark,
          },
        },
      };
    },
    list_revisions: async (args = {}) => {
      ensureRevisions(actor.instance, actorName(actor));
      const history = [...actor.instance.revisions.history].reverse();
      const limit = Math.min(Math.max(Number(args.limit) || 50, 1), REVISION_RETENTION);
      const offset = Math.max(Number(args.offset) || 0, 0);
      return {
        revisions: history.slice(offset, offset + limit).map((r) => ({
          revision: r.revision, hash: r.hash, at: r.at, actor: r.actor,
          action: r.action, unitCount: unitsOf(r.doc).length,
        })),
        currentRevision: actor.instance.revisions.current,
        currentHash: actor.instance.revisions.hash,
        retention: REVISION_RETENTION,
        total: history.length,
        nextOffset: offset + limit < history.length ? offset + limit : null,
      };
    },
    rollback: async (args) => {
      const target = Number(args.revision);
      if (!Number.isInteger(target)) throw new Error("revision (integer) is required");
      ensureRevisions(actor.instance, actorName(actor));
      const entry = actor.instance.revisions.history.find((r) => r.revision === target);
      if (!entry) {
        throw teachingError("revision-not-found",
          `no such revision: ${target} (retention is the last ${REVISION_RETENTION}; current is ${actor.instance.revisions.current})`);
      }
      // doc+overlay only: tasks, tokens, and keys are never touched.
      actor.instance.grammarDoc = structuredClone(entry.doc);
      actor.instance.overlay = structuredClone(entry.overlay || []);
      record(actor, "dashboard.rollback", { rolledBackTo: target, hash: entry.hash });
      return {
        rolledBackTo: target,
        units: unitsOf(actor.instance.grammarDoc),
        overlay: actor.instance.overlay,
      };
    },
  });

  const wiringOps = (actor) => wrapOps(actor, rawWiringOps(actor));


  // theme ops: one implementation for builder editor (rest) and mcp theme
  // tools — same validation (src/theme.js), same warnings, same errors.
  // mutating theme tools run through mutate() like every wiring tool.
  function themePayload(actor) {
    const doc = ensureDoc(actor);
    const { definition, warnings, builtin } = resolveTheme(doc.shell?.theme);
    return {
      theme: doc.shell?.theme ?? "default",
      definition, warnings, builtin,
      username: actor.instance.username,
      catalogue: themeEditorCatalogue(),
      builtins: BUILTIN_THEMES,
    };
  }
  function currentTheme(actor) {
    const doc = ensureDoc(actor);
    return { stored: doc.shell?.theme ?? "default", ...resolveTheme(doc.shell?.theme) };
  }
  // editing one token/type/binding materializes the current definition;
  // a built-in becomes the tenant's own named look rather than silently
  // forking "default".
  function materializeTheme(actor) {
    const { definition, builtin } = currentTheme(actor);
    const draft = structuredClone(definition);
    const warnings = [];
    if (builtin) {
      const name = `${actor.instance.username.toLowerCase()}-look`;
      warnings.push(`materialized built-in theme "${builtin}" as custom theme "${name}" for this edit`);
      draft.name = name;
      draft.title = `${actor.instance.username} look`;
    }
    return { draft, warnings };
  }
  function applyThemeDraft(actor, draft, action, extraWarnings = []) {
    const { definition, warnings } = validateThemeDefinition(draft);
    const doc = structuredClone(ensureDoc(actor));
    doc.shell = { ...(doc.shell || {}), theme: definition };
    setDoc(actor, doc, action);
    return {
      theme: definition, definition, builtin: null,
      warnings: [...extraWarnings, ...warnings],
    };
  }
  function requireOwnNamespace(actor, name, kind) {
    const owner = actor.instance.username.toLowerCase();
    if (typeof name !== "string" || !name.includes(":")) return; // base/primitive: validation teaches
    if (!name.startsWith(owner + ":")) {
      throw teachingError(kind === "type" ? "theme-validation-failed" : "unknown-token",
        `${kind} "${name}" is not in this tenant's namespace ("${owner}:…") — custom tokens/types live in your own namespace, e.g. "${owner}:${name.split(":")[1] || "glow"}"`,
        { path: kind === "type" ? `theme.tokenTypes.${name}` : `theme.tokens.${name}` });
    }
  }

  const rawThemeOps = (actor) => ({
    get_theme: async () => {
      const { stored, definition, warnings, builtin } = currentTheme(actor);
      return { theme: stored, definition, warnings, builtin, ...VERSIONS, ...revisionOf(actor) };
    },
    set_theme: async (input) => {
      const raw = input?.theme ?? input?.definition ?? input?.name;
      if (raw === undefined) throw new Error("theme (built-in name or definition object) is required");
      const { definition, warnings, builtin } = resolveTheme(raw);
      const doc = structuredClone(ensureDoc(actor));
      // built-ins store as the name; custom definitions store
      // normalized, so export/import carries exactly what renders.
      doc.shell = { ...(doc.shell || {}), theme: builtin || definition };
      setDoc(actor, doc, "theme.set");
      record(actor, "theme.set.detail", {
        name: definition.name, structure: definition.structure, builtin,
      });
      return { theme: builtin || definition, definition, warnings, builtin };
    },
    list_theme_tokens: async () => {
      const { definition, warnings, builtin } = currentTheme(actor);
      const resolved = resolvedTokenValues(definition);
      const tokens = [];
      for (const [name, spec] of Object.entries(BASE_TOKENS)) {
        const entry = definition.tokens?.[name];
        tokens.push({
          name, type: entry?.type || spec.type,
          value: resolved[name],
          ...(entry?.ref ? { ref: entry.ref } : {}),
          source: entry ? "override" : "base",
          description: spec.description,
        });
      }
      for (const [name, entry] of Object.entries(definition.tokens || {})) {
        if (Object.prototype.hasOwnProperty.call(BASE_TOKENS, name)) continue;
        tokens.push({
          name, type: entry.type, value: resolved[name],
          ...(entry.ref ? { ref: entry.ref } : {}),
          ...(entry.fallback !== undefined ? { fallback: entry.fallback } : {}),
          source: "custom",
          ...(entry.description ? { description: entry.description } : {}),
        });
      }
      return {
        themeName: definition.name, structure: definition.structure, builtin,
        tokens,
        tokenTypes: definition.tokenTypes || {},
        primitiveTypes: PRIMITIVE_TYPES,
        componentSlots: Object.fromEntries(Object.entries(COMPONENT_SLOTS).map(
          ([slot, spec]) => [slot, { label: spec.label, properties: spec.properties }])),
        components: definition.components || {},
        warnings, ...VERSIONS, ...revisionOf(actor),
      };
    },
    define_token_type: async (args) => {
      const name = args.name;
      if (!name) throw new Error("name is required (namespaced, e.g. \"<username>:soft-shadow\")");
      requireOwnNamespace(actor, name, "type");
      const def = args.definition || {
        valueType: args.valueType,
        ...(args.values !== undefined ? { values: args.values } : {}),
        ...(args.min !== undefined ? { min: args.min } : {}),
        ...(args.max !== undefined ? { max: args.max } : {}),
        ...(args.default !== undefined ? { default: args.default } : {}),
        ...(args.fallback !== undefined ? { fallback: args.fallback } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
      };
      const { draft, warnings } = materializeTheme(actor);
      draft.tokenTypes = { ...(draft.tokenTypes || {}), [name]: def };
      const result = applyThemeDraft(actor, draft, "theme.define_token_type", warnings);
      return { ...result, tokenType: { name, definition: result.definition.tokenTypes[name] } };
    },
    set_token: async (args) => {
      const name = args.name || args.token?.name;
      if (!name) throw new Error("name is required (base token or \"<username>:<name>\")");
      requireOwnNamespace(actor, name, "token");
      const entry = args.token && typeof args.token === "object" && (args.token.type || args.token.value !== undefined)
        ? { type: args.token.type, value: args.token.value, ref: args.token.ref, fallback: args.token.fallback, description: args.token.description }
        : {
            type: args.type || BASE_TOKENS[name]?.type,
            value: args.value, ref: args.ref,
            fallback: args.fallback, description: args.description,
          };
      for (const key of Object.keys(entry)) if (entry[key] === undefined) delete entry[key];
      if (!entry.type) {
        throw teachingError("unknown-token",
          `custom token "${name}" needs a type — a primitive (${PRIMITIVE_TYPES.join(", ")}) or a type you declared with define_token_type`,
          { path: `theme.tokens.${name}.type` });
      }
      const { draft, warnings } = materializeTheme(actor);
      draft.tokens = { ...(draft.tokens || {}), [name]: entry };
      const result = applyThemeDraft(actor, draft, "theme.set_token", warnings);
      return { ...result, token: { name, ...result.definition.tokens[name] } };
    },
    remove_token: async (args) => {
      const name = args.name;
      if (!name) throw new Error("name is required");
      const { definition } = currentTheme(actor);
      if (!definition.tokens?.[name]) {
        throw teachingError("unknown-token",
          `token "${name}" is not set in this theme definition${BASE_TOKENS[name] ? " (it is a base token at its default; nothing to remove)" : ""} — call list_theme_tokens`,
          { path: `theme.tokens.${name}` });
      }
      const { draft, warnings } = materializeTheme(actor);
      delete draft.tokens[name];
      const result = applyThemeDraft(actor, draft, "theme.remove_token", warnings);
      return { ...result, removed: name };
    },
    set_component_binding: async (args) => {
      const slot = args.slot || args.component;
      const property = args.property;
      if (!slot) throw new Error("slot is required (see list_theme_tokens componentSlots)");
      if (!property) throw new Error("property is required");
      if (!COMPONENT_SLOTS[slot]) {
        throw teachingError("unknown-component-slot",
          `unknown component slot "${slot}" — slots are: ${Object.keys(COMPONENT_SLOTS).join(", ")}`,
          { path: `theme.components.${slot}` });
      }
      if (!COMPONENT_SLOTS[slot].properties[property]) {
        throw teachingError("unknown-component-slot",
          `slot "${slot}" has no styleable property "${property}" — its properties are: ${Object.keys(COMPONENT_SLOTS[slot].properties).join(", ")}`,
          { path: `theme.components.${slot}.${property}` });
      }
      const binding = args.binding !== undefined ? args.binding
        : args.token !== undefined
          ? (args.fallback !== undefined ? { token: args.token, fallback: args.fallback } : args.token)
          : args.value !== undefined
            ? (args.fallback !== undefined ? { value: args.value, fallback: args.fallback } : { value: args.value })
            : undefined;
      if (binding === undefined) throw new Error("token, value, or binding is required");
      const { draft, warnings } = materializeTheme(actor);
      draft.components = { ...(draft.components || {}) };
      draft.components[slot] = { ...(draft.components[slot] || {}), [property]: binding };
      const result = applyThemeDraft(actor, draft, "theme.set_component_binding", warnings);
      return { ...result, binding: { slot, property, value: result.definition.components[slot][property] } };
    },
    export_theme: async () => {
      const { stored, definition, warnings, builtin } = currentTheme(actor);
      return {
        theme: stored, definition, builtin, warnings,
        text: JSON.stringify(definition, null, 2) + "\n",
        ...VERSIONS, ...revisionOf(actor),
      };
    },
    import_theme: async (args) => {
      let raw = args.theme ?? args.definition ?? args.text;
      if (raw === undefined || raw === null) throw new Error("theme definition (object or json text) is required");
      if (typeof raw === "string" && raw.trim().startsWith("{")) {
        try { raw = JSON.parse(raw); }
        catch (err) {
          throw teachingError("invalid-argument",
            `theme text is not valid json (${err.message}) — export with export_theme and import that text unchanged`);
        }
      }
      if (raw && typeof raw === "object" && Number(raw.version) > VERSIONS.themeVersion) {
        throw teachingError("theme-version-unsupported",
          `import carries theme version ${raw.version}; this instance speaks theme version ${VERSIONS.themeVersion}`,
          { path: "theme.version" });
      }
      const { definition, warnings, builtin } = resolveTheme(raw);
      const doc = structuredClone(ensureDoc(actor));
      doc.shell = { ...(doc.shell || {}), theme: builtin || definition };
      setDoc(actor, doc, "theme.import");
      return { theme: builtin || definition, definition, warnings, builtin };
    },
    preview_theme: async (input = {}) => {
      const raw = input?.theme ?? input?.definition ?? input?.name ??
        ensureDoc(actor).shell?.theme ?? "default";
      const { definition, warnings, builtin } = resolveTheme(raw);
      // preview shows the definition's own token values even when the
      // catalogue selector would override them on the dashboard.
      const forCss = structuredClone(definition);
      forCss.chrome = { ...(forCss.chrome || {}), selector: false };
      const css = themeFragmentCss(forCss, "#theme-preview .dg") + "\n" +
        themePageCss(forCss, `body.theme-${definition.structure}`);
      return { definition, warnings, builtin, css, preview: { css } };
    },
  });

  const themeOps = (actor) => wrapOps(actor, rawThemeOps(actor));

  // rest compat: builder editor save/preview keep their payload shapes.
  async function setTheme(actor, input) {
    const result = await themeOps(actor).set_theme(input || {});
    if (input?.dryRun) return result;
    return {
      ...themePayload(actor),
      warnings: result.warnings,
      revision: result.revision, hash: result.hash, diff: result.diff,
    };
  }
  function previewTheme(actor, input) {
    return rawThemeOps(actor).preview_theme(input || {});
  }

  function diagnostics(actor) {
    const instance = actor.instance;
    const byStatus = {};
    for (const row of instance.tasks) byStatus[row.status] = (byStatus[row.status] || 0) + 1;
    return {
      instanceId: instance.id,
      username: instance.username,
      encrypted: instance.encrypted,
      publicView: instance.publicView,
      unitCount: unitsOf(instance.grammarDoc).length,
      overlayComponents: (instance.overlay || []).map((o) => o.id),
      taskCount: instance.tasks.length,
      tasksByStatus: byStatus,
      tokenCount: instance.tokens.filter((t) => !t.revokedAt && !isTokenExpired(t)).length,
      expiredTokenCount: instance.tokens.filter((t) => !t.revokedAt && isTokenExpired(t)).length,
      passkeyCount: (instance.passkeys || []).length,
      providers: listProviders(instance, env).map((p) => ({
        id: p.id, scope: p.scope, state: p.instance.state,
        health: p.instance.health, cacheWatermark: p.instance.cacheWatermark,
      })),
      authBridgeEnabled: Boolean(instance.authBridge?.enabled),
      theme: (() => {
        try {
          const { definition, builtin } = resolveTheme(instance.grammarDoc?.shell?.theme);
          return { name: definition.name, structure: definition.structure, builtin };
        } catch { return { name: null, structure: null, builtin: null }; }
      })(),
      auditCount: instance.audit.length,
      grammarCorePresent: core.present,
      actor: actorName(actor),
      ...VERSIONS,
      ...(instance.grammarDoc ? revisionOf(actor) : { revision: 0, hash: null }),
      units: unitsOf(instance.grammarDoc).map((u) => ({
        id: u.id, component: u.component, paneId: u.paneId, binding: u.binding,
        provider: providerInfo(actor, u.binding),
      })),
      tokenScopes: {
        wiring: instance.tokens.filter((t) => t.class === "wiring" && !t.revokedAt && !isTokenExpired(t)).length,
        task: instance.tokens.filter((t) => t.class === "task" && !t.revokedAt && !isTokenExpired(t)).length,
      },
      lastValidationErrors: instance.audit
        .filter((a) => a.action === "mcp.call" && a.detail?.resultCode && a.detail.resultCode !== "ok")
        .slice(-5)
        .map((a) => ({ ts: a.ts, tool: a.detail.tool, code: a.detail.resultCode })),
    };
  }

  function mcpOps(actor) {
    return {
      ...wiringOps(actor),
      ...themeOps(actor),
      task_create: (args) => createTask(actor, args),
      task_list: () => listTasks(actor).then((tasks) => ({ tasks })),
      task_update: (args) => updateTask(actor, args.id, args),
      task_filter: (args) => listTasks(actor, args).then((tasks) => ({ tasks })),
      docs_search: async ({ query }) => {
        if (!query) throw new Error("query is required");
        const { source, text } = readDocs();
        const needle = String(query || "").toLowerCase();
        const hits = text.split("\n")
          .map((line, i) => ({ line: i + 1, text: line }))
          .filter((h) => needle && h.text.toLowerCase().includes(needle))
          .slice(0, 50);
        return { source, query, hits };
      },
      docs_read: async () => {
        const { source, text } = readDocs();
        return { source, text: text.slice(0, 20000) };
      },
      diagnostics: async () => diagnostics(actor),
      list_providers: async () => ({ providers: providersForMcp(actor) }),
      list_audit: async (args = {}) => {
        const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
        const offset = Math.max(Number(args.offset) || 0, 0);
        const all = [...actor.instance.audit].reverse(); // newest first
        return {
          audit: all.slice(offset, offset + limit),
          total: all.length, limit, offset,
          nextOffset: offset + limit < all.length ? offset + limit : null,
          note: "this list_audit call itself is appended after it returns; the next call shows it",
        };
      },
      support_propose: async ({ title, body }) => {
        if (!title || !body) throw new Error("title and body are required");
        const instance = actor.instance;
        instance.supportProposals = instance.supportProposals || [];
        const proposal = { id: `prop-${instance.supportProposals.length + 1}`, title: String(title || ""), body: String(body || ""), by: actorName(actor), at: new Date().toISOString(), state: "candidate" };
        instance.supportProposals.push(proposal);
        audit(instance, actorName(actor), "support.propose", { proposalId: proposal.id });
        store.save();
        return { proposalId: proposal.id, state: proposal.state };
      },
    };
  }

  // ----- html -----

  const css = `
    *{box-sizing:border-box}
    body{margin:0;font-family:system-ui,sans-serif;line-height:1.45;background:#111;color:#f2f2f2}
    main{max-width:720px;margin:0 auto;padding:16px}
    h1{font-size:1.4rem} h2{font-size:1.1rem;margin-top:28px}
    label{display:block;margin:12px 0 4px}
    input,select,textarea,button{font:inherit;font-size:16px;width:100%;min-height:44px;padding:10px;border-radius:8px;border:1px solid #666;background:#1c1c1c;color:#f2f2f2}
    button{width:auto;cursor:pointer;background:#2a2a2a}
    button.primary{background:#f2f2f2;color:#111;font-weight:600}
    .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    .row>*{flex:1 1 auto}
    .card{border:1px solid #444;border-radius:10px;padding:12px;margin:10px 0;background:#181818}
    .chip{display:inline-block;border:1px solid #888;border-radius:999px;padding:1px 8px;margin-right:6px;font-size:.85rem}
    .muted{color:#bbb} .error{color:#ffb3b3}
    textarea{min-height:88px}
    ul{padding-left:20px}
    @media (min-width:640px){main{padding:24px}}
  `;

  function ogHead(origin, title, description) {
    const base = origin || "";
    return `<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${escapeHtml(base)}/">
<meta property="og:site_name" content="dashboard grammar">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${escapeHtml(base)}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="dashboard grammar — a dashboard is a document, units in a row">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${escapeHtml(base)}/og.png">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%23111'/%3E%3Ctext x='2' y='12' fill='%237dff9a' font-size='11'%3E%E2%96%B8%3C/text%3E%3C/svg%3E">`;
  }

  function loginPage(error = "", origin = "") {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dashboard grammar — login</title>
${ogHead(origin, "dashboard grammar", "a dashboard is a document: units, builder, templates, mcp, split-field encryption. synthetic demo.")}
<style>${css}</style></head>
<body><main>
<h1>dashboard</h1>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
<form method="post" action="/login">
<label for="username">username</label>
<input id="username" name="username" autocomplete="username" required>
<label for="passcode">passcode</label>
<input id="passcode" name="passcode" type="password" autocomplete="current-password" required>
<p><button class="primary" type="submit">log in</button></p>
</form>
<p><button id="passkey" type="button">use passkey</button></p>
<p id="passkey-msg" class="muted" role="status"></p>
<script>
const b64urlToBuf = (s) => {
  const b64 = s.replaceAll("-","+").replaceAll("_","/");
  const bin = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer;
};
const bufToB64url = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
};
document.getElementById("passkey").addEventListener("click", async () => {
  const msg = document.getElementById("passkey-msg");
  try {
    const username = document.getElementById("username").value.trim();
    const res = await fetch("/api/passkey/options", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({username}),
    });
    const options = await res.json();
    if (!window.PublicKeyCredential) throw new Error("no webauthn");
    const credential = await navigator.credentials.get({publicKey: {
      challenge: b64urlToBuf(options.challenge),
      rpId: options.rp.id,
      timeout: options.timeout,
      userVerification: "required",
      allowCredentials: (options.allowCredentials || []).map((c) => ({
        type: "public-key", id: b64urlToBuf(c.id), transports: c.transports,
      })),
    }});
    const verify = await fetch("/api/passkey/verify", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({username, credential: {
        id: credential.id,
        rawId: bufToB64url(credential.rawId),
        type: credential.type,
        response: {
          clientDataJSON: bufToB64url(credential.response.clientDataJSON),
          authenticatorData: bufToB64url(credential.response.authenticatorData),
          signature: bufToB64url(credential.response.signature),
          userHandle: credential.response.userHandle ? bufToB64url(credential.response.userHandle) : null,
        },
      }}),
    });
    if (!verify.ok) throw new Error("verify refused");
    const result = await verify.json();
    if (result.keyLocked) {
      msg.textContent = "signed in with passkey — encrypted content stays locked until passcode login. opening dashboard…";
    }
    location.href = "/";
  } catch {
    msg.textContent = "passkey sign-in did not work here — use your passcode.";
  }
});
</script>
</main></body></html>`;
  }

  function fallbackRender(instance, tasks) {
    const units = unitsOf(instance.grammarDoc);
    const unitHtml = units.length
      ? units.map((u) => '<div class="card"><strong>' + escapeHtml(u.title || u.component || "unit") + "</strong> " +
          '<span class="chip">\u25a6 ' + escapeHtml(u.component || "unit") + "</span>" +
          '<span class="chip">binding: ' + escapeHtml(u.binding || "") + "</span></div>").join("")
      : '<p class="muted">no units yet — add one in the builder below.</p>';
    const taskHtml = tasks.map((t) => '<div class="card">' +
        '<span class="chip">' + escapeHtml(STATUS_MARK[t.status] || t.status) + "</span>" +
        '<span class="chip">' + escapeHtml(PRIORITY_MARK[t.priority] || t.priority) + "</span>" +
        (t.group ? '<span class="chip">▸ group: ' + escapeHtml(t.group) + "</span>" : "") +
        (t.due ? '<span class="chip">due ' + escapeHtml(t.due) + "</span>" : "") +
        "<div>" + (t.content ? escapeHtml(t.content.title) : "\u25a3 encrypted content") + "</div>" +
        (t.content?.body ? '<div class="muted">' + escapeHtml(t.content.body) + "</div>" : "") +
      "</div>").join("");
    return unitHtml + "<h2>tasks</h2>" + (taskHtml || '<p class="muted">no tasks.</p>');
  }

  // producer side of the binding contract: binding strings like
  // tasks:<group>, counts:open, series:week, catalog:projects,
  // record:focus, notes:digest resolve against this instance's task rows,
  // shaped to the component's declared dataShape. encrypted rows without a
  // session key arrive as metadata with an encrypted placeholder title.
  function dataByBinding(instance, tasks) {
    const records = tasks.map((t) => ({
      id: t.id,
      title: t.content ? t.content.title : "\u25a3 encrypted",
      detail: t.content?.body || "",
      summary: t.content?.body || "",
      body: t.content?.body || "",
      status: t.status,
      priority: t.priority,
      due: t.due,
      group: t.group,
      source: t.group || "tasks",
      time: t.createdAt,
    }));
    const byGroup = (group) => {
      if (!group || group === "all") return records;
      if (group === "needs-you" || group === "open") return records.filter((r) => r.status !== "done");
      if (group === "today") return records.filter((r) => r.group === "today" || r.status === "doing");
      return records.filter((r) => r.group === group);
    };
    const data = {};
    for (const unit of unitsOf(instance.grammarDoc)) {
      const binding = unit.binding || "tasks:all";
      if (binding in data) continue;
      const [source, arg] = binding.split(":");
      const shape = mergedRegistry(core, instance)?.[unit.component]?.dataShape;
      if (shape === "count" || source === "counts") {
        const rows = arg === "open" || !arg
          ? records.filter((r) => r.status !== "done")
          : byGroup(String(arg).replace(/-active$/, "")).filter((r) => r.status !== "done");
        data[binding] = { value: rows.length, label: unit.settings?.label || arg || "open", status: rows.some((r) => r.status === "blocked") ? "blocked" : "ok" };
      } else if (shape === "series" || source === "series") {
        const counts = new Map();
        for (const r of records) counts.set(r.group || "tasks", (counts.get(r.group || "tasks") || 0) + 1);
        data[binding] = [...counts.entries()].map(([label, value]) => ({ label, value }));
      } else if (shape === "record" || source === "record") {
        const first = byGroup(arg === "focus" ? null : arg)[0];
        data[binding] = first
          ? { title: first.title, status: first.status, group: first.group || "", due: first.due || "" }
          : { title: "nothing in focus", status: "open" };
      } else if (source === "catalog") {
        data[binding] = byGroup(arg);
      } else if (source === "notes") {
        data[binding] = records;
      } else {
        data[binding] = byGroup(arg);
      }
    }
    return data;
  }

  function providerHealth(instance, providerId, health, state) {
    instance.providers = instance.providers || {};
    const cur = instance.providers[providerId] || {};
    const changed = cur.state !== state || cur.health?.ok !== health.ok;
    cur.health = health;
    if (cur.state !== "revoked") cur.state = state;
    if (health.ok) cur.cacheWatermark = health.at;
    instance.providers[providerId] = cur;
    if (changed) store.save();
  }

  // provider-aware render: bindings resolve through src/providers.js
  // (local tasks + dashboard feed public/authed by audience). stale and
  // error states render as visible words above the units — never a
  // silent empty, never a silent fallback listing. public audience:
  // authed-scope units are dropped from the doc before render and their
  // provider is never fetched.
  async function renderSection(instance, tasks, audience = "authed") {
    const fn = core.render.renderDashboard || core.grammar.renderDashboard;
    if (typeof fn !== "function" || !instance.grammarDoc?.panes) {
      return `<p class="error">◆ dashboard renderer unavailable — grammar core not loaded</p>` +
        fallbackRender(instance, tasks);
    }
    const doc = structuredClone(instance.grammarDoc);
    if (audience === "public") {
      for (const pane of doc.panes) {
        pane.units = pane.units.filter((u) => providerForBinding(u.binding, "public"));
      }
    }
    const { data, meta } = await resolveBindings(instance, doc, {
      audience,
      localData: dataByBinding(instance, tasks),
      env, fetchImpl,
      onHealth: (pid, health, state) => providerHealth(instance, pid, health, state),
    });
    const words = Object.entries(meta)
      .filter(([, m]) => m.error || m.stale)
      .map(([binding, m]) =>
        `<p class="error">◆ ${escapeHtml(binding)}: ${escapeHtml(m.error || `provider "${m.provider}" is ${m.state}; data may be stale`)}</p>`)
      .join("");
    let rendered;
    try {
      rendered = await fn(doc, data, overlayMap(core, instance));
      if (typeof rendered !== "string" || !rendered) throw new Error("renderer returned nothing");
    } catch (err) {
      return words + `<p class="error">◆ dashboard render failed: ${escapeHtml(String(err?.message || err))}</p>`;
    }
    // entry detail + dispatch reveal (authed only, tenant custom
    // wiring over base grouped/work rows): clicking an entry opens
    // its sheet — full details, copy-request, bidipoqo dispatch box
    // with suggestion + confirm. no bottom form wall. public view
    // gets none of this (zero action affordances).
    let dispatch = "";
    if (audience === "authed") {
      const items = [...(data["groups:needs-you"] || []), ...(data["groups:still-on-board"] || []),
        ...(data["projects:in-motion"] || [])].filter((r) => r.taskId);
      const seen = new Set();
      const uniq = items.filter((r) => !seen.has(r.taskId) && seen.add(r.taskId));
      if (uniq.length) {
        const suggestion = (r) => {
          const req = String(r.request || "").trim();
          if (req && !req.startsWith("None")) return req;
          if (r.status === "waiting") return "check whether the thing this is waiting on has moved, and report back what changed.";
          if (r.status === "needs_you") return "do the prep for this so oz only has to make the call — report back what the call is and what you recommend.";
          return "look at this task and either do it or report back what's blocking it and what should happen next.";
        };
        dispatch = `<div class="dg-entry-overlay" id="entryOverlay" hidden><div class="dg-entry-sheet" role="dialog" aria-modal="true" aria-label="entry detail">` +
          `<button type="button" class="btn" data-entry-close aria-label="close">✕ close</button>` +
          uniq.map((r) => `
<section data-entry-sheet="${escapeHtml(r.taskId)}" hidden>
<p class="muted">${escapeHtml(r.group || r.tag || "entry")}</p>
<h2>${escapeHtml(r.title)}</h2>
${r.detail ? `<p>${escapeHtml(r.detail)}</p>` : ""}
<div class="dg-sheet-meta"><span class="chip">▸ ${escapeHtml(r.status || "")}</span>${r.priority ? `<span class="chip">${escapeHtml(r.priority)}</span>` : ""}${r.date ? `<span class="chip">${escapeHtml(r.date)}</span>` : ""}${r.dispatch_state ? `<span class="chip">■ dispatch: ${escapeHtml(r.dispatch_state)}</span>` : ""}</div>
${r.details ? `<h3>the details</h3><p>${escapeHtml(r.details)}</p>` : ""}
${r.source?.url ? `<h3>source</h3><p><a href="${escapeHtml(r.source.url)}" target="_blank" rel="noopener">${escapeHtml(r.source.label || "source")}</a></p>` : ""}
${r.dispatch_report ? `<h3>dispatch report</h3><p>${escapeHtml(r.dispatch_report)}</p>` : ""}
${r.request ? `<h3>continue with Muse</h3><textarea readonly data-request-box>${escapeHtml(r.request)}</textarea><p><button type="button" class="btn" data-copy-request>copy request</button></p>` : ""}
<h3>dispatch to Muse</h3>
<form class="dispatch-form" data-task-id="${escapeHtml(r.taskId)}">
<p class="muted"><b>suggestion:</b> ${escapeHtml(suggestion(r))}</p>
<label>instruction<textarea name="instruction" required maxlength="2000">${escapeHtml(suggestion(r))}</textarea></label>
<p><button type="submit">dispatch</button>
<button type="button" class="dispatch-status">status</button></p>
<div class="dispatch-confirm" hidden><p>this wakes a worker — send?</p>
<p><button type="button" class="dispatch-send">send</button>
<button type="button" class="dispatch-cancel">cancel</button></p></div>
<p class="dispatch-msg muted" role="status"></p>
</form></section>`).join("") + `</div></div>`;
      }
    }
    return words + rendered + dispatch;
  }


  // ----- theme page chrome -----
  // visual style is grammar (shell.theme); the host page stamps the
  // structure class on <body>, emits page css, and — hub chrome
  // only — the topbar/intro/pet/selector the original dashboard
  // carries. selector mounts on the authed dashboard only; public
  // view gets the pet and no selector; login stays default.

  function themeOf(instance) {
    return resolveTheme(instance?.grammarDoc?.shell?.theme);
  }

  function themeHeadHtml(definition, { selector = false } = {}) {
    if (definition.structure !== "hub" && !selector) return "";
    const parts = [];
    if (selector) parts.push(themeBootHtml());
    parts.push(`<link rel="stylesheet" href="/theme-catalogue.css">`);
    if (selector) {
      parts.push(`<link rel="stylesheet" href="https://themes.casuconsulto.click/selector.css">`);
      parts.push(`<script src="https://themes.casuconsulto.click/selector.js" defer></script>`);
    }
    return parts.join("\n");
  }

  function bodyAttrs(definition) {
    return `class="theme-${escapeHtml(definition.structure)}" data-dg-theme="${escapeHtml(definition.name)}"`;
  }

  function pageStyleHtml(definition) {
    return `<style>${css}\n${themePageCss(definition, `body.theme-${definition.structure}`)}</style>`;
  }

  const ICON_REFRESH = `<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4"/></svg>`;
  const ICON_THEME = `<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M3.5 12h17M6 6c2 2 4 3 6 3s4-1 6-3M6 18c2-2 4-3 6-3s4 1 6 3"/></svg>`;
  const ICON_CUSTOMIZE = `<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>`;
  const ICON_CLOCK = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`;

  function hubTopbarHtml({ authed = false, builder = false, publicView = false, username = "" } = {}) {
    const parts = [`<a class="btn" href="${builder ? "/builder" : authed ? "/" : ""}" aria-label="refresh">${ICON_REFRESH}refresh</a>`];
    if (authed && !builder)
      parts.push(`<button class="btn" id="themeBtn" type="button">${ICON_THEME}theme</button>`);
    if (builder)
      parts.push(`<a class="btn" href="#theme-editor">${ICON_THEME}theme</a>`);
    if (authed && !builder)
      parts.push(`<button class="btn" id="customizeBtn" type="button">${ICON_CUSTOMIZE}customize</button>`);
    if (authed && !builder)
      parts.push(`<a class="btn" href="/builder#account">⚿ account</a>`);
    if (!authed && !builder)
      parts.push(`<button class="btn" id="themeBtn" type="button">${ICON_THEME}theme</button>`);
    if (builder)
      parts.push(`<a class="btn" href="/">${ICON_CUSTOMIZE}dashboard</a>`);
    if (authed && publicView && username)
      parts.push(`<a class="btn" href="/view/${escapeHtml(username)}">◎ public view</a>`);
    if (authed)
      parts.push(`<form method="post" action="/logout" style="display:contents"><button class="btn" type="submit">log out</button></form>`);
    return `<div class="topbar">${parts.join("")}</div>`;
  }

  function hubIntroHtml(instance, definition, { pet = false, title = null } = {}) {
    const tz = definition.chrome?.timezone || "UTC";
    const now = new Date();
    const dateText = new Intl.DateTimeFormat("en-US", {
      weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: tz,
    }).format(now).toLowerCase();
    const timeText = new Intl.DateTimeFormat("en-US", {
      hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short", timeZone: tz,
    }).format(now).toLowerCase();
    const heading = title || instance.grammarDoc?.title || "dashboard";
    return `<header class="intro"><div class="intro-copy">` +
      `<p class="eyebrow">${escapeHtml(dateText)}</p>` +
      `<h1>${escapeHtml(heading)}</h1>` +
      (definition.chrome?.subtitle
        ? `<p class="sub">${escapeHtml(definition.chrome.subtitle)}</p>` : "") +
      `<div class="updated">${ICON_CLOCK}<span>rendered ${escapeHtml(dateText)}, ${escapeHtml(timeText)}</span></div>` +
      `</div>${pet && definition.chrome?.pet ? petHtml() : ""}</header>`;
  }

  function customizeSheetHtml() {
    const sections = [["checkins","the battery"],["for-you","for you"],["coming-up","coming up"],
      ["at-a-glance","today at a glance"],["travel","today's travel"],["projects","projects in motion"],
      ["repos","github repos"],["digest","daily tech digest"],["shared","shared with you"],["crossword","a small pause"]];
    return `<div class="overlay" id="customizeOverlay" role="dialog" aria-modal="true" aria-label="customize">
<div class="sheet"><div class="sheetwrap">
<button class="xbtn" id="customizeClose" type="button" aria-label="close">✕</button>
<p class="kicker">settings</p><h2>customize</h2>
<h3>layout</h3>
<div class="row" role="group" aria-label="layout">
<button type="button" data-layout="comfortable">comfortable</button>
<button type="button" data-layout="compact">compact</button></div>
<h3>sections</h3>
${sections.map(([key,label]) => `<label><input type="checkbox" data-section-pref="${key}" style="width:auto;min-height:auto"> ${label}</label>`).join("")}
<p><button type="button" id="customizeCancel">cancel</button>
<button type="button" id="customizeReset">reset layout</button>
<button type="button" id="customizeApply" class="primary">apply</button></p>
<p><a href="/builder">open builder</a> · <a href="/builder#account">account / passkey</a></p>
</div></div></div>`;
  }
  function customizeScript() {
    return `
(function(){
  var KEY="muse-dash-prefs";
  function load(){ try { return JSON.parse(localStorage.getItem(KEY)||"{}") || {}; } catch { return {}; } }
  function apply(prefs){
    document.body.dataset.layout = prefs.layout || "comfortable";
    for (var el of document.querySelectorAll("[data-unit]")) {
      var key = el.getAttribute("data-unit");
      el.style.display = prefs[key] === false ? "none" : "";
    }
  }
  var stored = load(); apply(stored);
  var draft = null;
  var overlay = document.getElementById("customizeOverlay");
  var btn = document.getElementById("customizeBtn");
  if (!overlay || !btn) return;
  function sync(){
    for (var b of overlay.querySelectorAll("[data-layout]"))
      b.setAttribute("aria-pressed", String(b.getAttribute("data-layout") === (draft.layout || "comfortable")));
    for (var c of overlay.querySelectorAll("[data-section-pref]"))
      c.checked = draft[c.getAttribute("data-section-pref")] !== false;
  }
  function open(){ draft = {...stored}; sync(); overlay.classList.add("open"); }
  function close(revert){ if (revert) apply(stored); overlay.classList.remove("open"); }
  btn.addEventListener("click", open);
  document.getElementById("customizeClose").addEventListener("click", () => close(true));
  document.getElementById("customizeCancel").addEventListener("click", () => close(true));
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(true); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay.classList.contains("open")) close(true); });
  for (var b of overlay.querySelectorAll("[data-layout]"))
    b.addEventListener("click", () => { draft.layout = b.getAttribute("data-layout"); sync(); apply(draft); });
  for (var c of overlay.querySelectorAll("[data-section-pref]"))
    c.addEventListener("change", () => { draft[c.getAttribute("data-section-pref")] = c.checked; apply(draft); });
  document.getElementById("customizeReset").addEventListener("click", () => {
    draft = { layout: "comfortable" }; sync(); apply(draft);
  });
  document.getElementById("customizeApply").addEventListener("click", () => {
    stored = {...draft};
    try { localStorage.setItem(KEY, JSON.stringify(stored)); } catch {}
    apply(stored); close(false);
  });
})();`;
  }

  // shared dashboard client behaviour: search toggle + filter,
  // status filter pills, pane tabs, catalog open/back, dispatch
  // forms. one script for dashboard, builder preview, public view.
  function dashboardClientScript({ dispatch = true } = {}) {
    return `
(function(){
  var searchInput=document.querySelector("[data-search-input]");
  var searchRow=document.querySelector("[data-search-row]");
  var activeStatus="";
  function applyFilter(){
    var q=searchInput?searchInput.value.trim().toLowerCase():"";
    for(var unit of document.querySelectorAll(".dg-unit")){
      var visible=0;
      for(var row of unit.querySelectorAll("[data-search-item]")){
        var text=row.getAttribute("data-search")||"";
        var hit=(!q||text.includes(q))&&(!activeStatus||text.includes(activeStatus));
        row.style.display=hit?"":"none";
        if(hit)visible++;
      }
      var noResults=unit.querySelector("[data-no-results]");
      if(noResults)noResults.hidden=!((q||activeStatus)&&visible===0);
    }
    var empty=document.querySelector("[data-empty-state]");
    if(empty){
      var anyVisible=false;
      for(var row of document.querySelectorAll("[data-search-item]"))
        if(row.style.display!=="none"){anyVisible=true;break;}
      empty.hidden=!((q||activeStatus)&&!anyVisible);
    }
  }
  for(var clearBtn of document.querySelectorAll("[data-clear-filter]")){
    clearBtn.addEventListener("click",function(){
      if(searchInput)searchInput.value="";
      activeStatus="";
      for(var other of document.querySelectorAll("[data-status-filter]"))
        other.setAttribute("aria-pressed",String(other.getAttribute("data-status-filter")===""));
      applyFilter();
    });
  }
  for(var toggle of document.querySelectorAll("[data-search-toggle]")){
    toggle.addEventListener("click",function(){
      if(!searchRow)return;
      var open=searchRow.hidden;
      searchRow.hidden=!open;
      toggle.setAttribute("aria-expanded",String(open));
      if(open&&searchInput)searchInput.focus();
    });
  }
  if(searchInput)searchInput.addEventListener("input",applyFilter);
  for(var pill of document.querySelectorAll("[data-status-filter]")){
    pill.addEventListener("click",function(){
      var status=pill.getAttribute("data-status-filter");
      activeStatus=status;
      for(var other of document.querySelectorAll("[data-status-filter]"))
        other.setAttribute("aria-pressed",String(other.getAttribute("data-status-filter")===activeStatus));
      applyFilter();
    });
  }
  for(var col of document.querySelectorAll("[data-collapse-unit]")){
    col.addEventListener("click",function(){
      var body=this.closest(".dg-unit").querySelector("[data-unit-body]");
      var open=this.getAttribute("aria-expanded")==="true";
      if(body)body.hidden=open;
      this.setAttribute("aria-expanded",String(!open));
      this.textContent=open?"▸":"▾";
    });
  }
  for(var solo of document.querySelectorAll("[data-axis-solo]")){
    solo.addEventListener("click",function(){
      var fig=this.closest(".dg-multi-axis"); if(!fig)return;
      var key=this.getAttribute("data-axis-solo");
      var active=this.getAttribute("aria-pressed")==="true";
      for(var chip of fig.querySelectorAll("[data-axis-solo]"))
        chip.setAttribute("aria-pressed",String(!active&&chip===this));
      for(var el of fig.querySelectorAll("[data-axis-series]"))
        el.style.display=(!active&&el.getAttribute("data-axis-series")!==key)?"none":"";
      var allBtn=fig.querySelector("[data-axis-all]");
      if(allBtn)allBtn.setAttribute("aria-pressed",String(active));
    });
  }
  for(var allBtn of document.querySelectorAll("[data-axis-all]")){
    allBtn.addEventListener("click",function(){
      var fig=this.closest(".dg-multi-axis"); if(!fig)return;
      for(var chip of fig.querySelectorAll("[data-axis-solo]"))chip.setAttribute("aria-pressed","false");
      for(var el of fig.querySelectorAll("[data-axis-series]"))el.style.display="";
      this.setAttribute("aria-pressed","true");
    });
  }
  for(var mt of document.querySelectorAll("[data-markers-toggle]")){
    mt.addEventListener("click",function(){
      var fig=this.closest(".dg-multi-axis"); if(!fig)return;
      var on=this.getAttribute("aria-pressed")==="true";
      this.setAttribute("aria-pressed",String(!on));
      this.textContent=on?"markers: dots":"markers: emoji";
      for(var m of fig.querySelectorAll(".dg-marker"))m.style.display=on?"none":"";
      for(var d of fig.querySelectorAll(".dg-dot"))d.hidden=!on;
    });
  }
  for(var exp of document.querySelectorAll("[data-expand-rows]")){
    exp.addEventListener("click",function(){
      var scope=this.closest(".dg-digest-group")||this.closest(".dg-unit")||document;
      var open=this.getAttribute("aria-expanded")==="true";
      for(var row of scope.querySelectorAll("[data-expandable-row]"))row.hidden=open;
      this.setAttribute("aria-expanded",String(!open));
      this.textContent=open?(this.getAttribute("data-more-label")||this.textContent):"▾ show less";
    });
  }
  for(var gh of document.querySelectorAll("[data-group-collapse]")){
    gh.addEventListener("click",function(){
      var body=this.parentElement.querySelector("[data-group-body]");
      var open=this.getAttribute("aria-expanded")==="true";
      if(body)body.hidden=open;
      this.setAttribute("aria-expanded",String(!open));
    });
  }
  for(var dh of document.querySelectorAll("[data-day-toggle]")){
    dh.addEventListener("click",function(){
      var card=this.closest(".dg-day-card");
      var body=card.querySelector("[data-day-body]");
      var open=this.getAttribute("aria-expanded")==="true";
      if(body)body.hidden=open;
      card.classList.toggle("collapsed",open);
      this.setAttribute("aria-expanded",String(!open));
    });
  }
  for(var wd of document.querySelectorAll("[data-week-day]")){
    wd.addEventListener("click",function(){
      var card=document.getElementById("day-"+this.getAttribute("data-week-day"));
      if(card&&card.classList.contains("collapsed")){
        var head=card.querySelector("[data-day-toggle]"); if(head)head.click();
      }
    });
  }
  for(var xw of document.querySelectorAll("[data-crossword]")){
    (function(root){
      var sheet=root.querySelector("[data-xw-sheet]");
      var inputs=[...root.querySelectorAll(".dg-xw-input")];
      var msg=root.querySelector("[data-xw-msg]");
      var sol=[]; try{sol=JSON.parse(root.getAttribute("data-solution")||"[]");}catch{}
      function load(){
        var saved=[]; try{saved=JSON.parse(localStorage.getItem("muse-dash-crossword")||"[]");}catch{}
        inputs.forEach((input,i)=>{input.value=saved[i]||"";});
      }
      function save(){ try{localStorage.setItem("muse-dash-crossword",JSON.stringify(inputs.map(i=>i.value)));}catch{} }
      root.querySelector("[data-xw-open]").addEventListener("click",function(){
        load(); sheet.hidden=false; if(inputs[0])inputs[0].focus();
      });
      root.querySelector("[data-xw-close]").addEventListener("click",function(){sheet.hidden=true;});
      inputs.forEach(function(input,i){
        input.addEventListener("input",function(){
          input.value=input.value.toUpperCase().replace(/[^A-Z]/g,"").slice(0,1);
          input.classList.remove("bad","good"); save();
          if(input.value&&inputs[i+1])inputs[i+1].focus();
        });
      });
      root.querySelector("[data-xw-check]").addEventListener("click",function(){
        var filled=0,right=0;
        inputs.forEach(function(input,i){
          input.classList.remove("bad","good");
          if(!input.value)return;
          filled++;
          var want=(sol[Math.floor(i/4)]||"")[i%4]||"";
          if(input.value===want){right++;input.classList.add("good");}
          else input.classList.add("bad");
        });
        msg.textContent=!filled?"type some letters first.":
          right===16?"solved — all 16 letters right.":right+" of 16 letters right so far.";
      });
      root.querySelector("[data-xw-clear]").addEventListener("click",function(){
        inputs.forEach(function(input){input.value="";input.classList.remove("bad","good");});
        try{localStorage.setItem("muse-dash-crossword","[]");}catch{}
        msg.textContent="";
      });
    })(xw);
  }
  for(var dg of document.querySelectorAll("[data-digest]")){
    (function(root){
      var editions=[...root.querySelectorAll("[data-digest-edition]")];
      var idx=editions.length-1;
      var older=root.querySelector("[data-digest-older]");
      var newer=root.querySelector("[data-digest-newer]");
      function show(next){
        idx=Math.max(0,Math.min(editions.length-1,next));
        editions.forEach(function(ed,i){ed.hidden=i!==idx;});
        older.disabled=idx===0; newer.disabled=idx===editions.length-1;
        var dateEl=root.querySelector("[data-digest-date]");
        var meta=editions[idx].querySelector(".dg-row-meta");
        if(dateEl&&meta)dateEl.textContent=(meta.textContent||"").split(" · ")[0];
        root.querySelector("[data-digest-count]").textContent="edition "+(idx+1)+" of "+editions.length;
        for(var chip of root.querySelectorAll("[data-digest-arch]"))
          chip.setAttribute("aria-pressed",String(Number(chip.getAttribute("data-digest-arch"))===idx));
      }
      older.addEventListener("click",function(){show(idx-1);});
      newer.addEventListener("click",function(){show(idx+1);});
      for(var chip of root.querySelectorAll("[data-digest-arch]"))
        chip.addEventListener("click",function(){show(Number(this.getAttribute("data-digest-arch")));});
      show(idx);
    })(dg);
  }
  for(var tab of document.querySelectorAll("[data-pane-tab]")){
    tab.addEventListener("click",function(){
      var paneId=tab.getAttribute("data-pane-tab");
      for(var other of document.querySelectorAll("[data-pane-tab]"))
        other.setAttribute("aria-selected",String(other===tab));
      for(var pane of document.querySelectorAll("[data-pane]"))
        pane.hidden=pane.getAttribute("data-pane")!==paneId;
    });
  }
  for(var opener of document.querySelectorAll("[data-catalog-open]")){
    opener.addEventListener("click",function(){
      var key=opener.getAttribute("data-catalog-open");
      var wrap=opener.closest("[data-catalog]");
      if(!wrap)return;
      for(var reader of wrap.querySelectorAll("[data-reader]"))
        reader.hidden=reader.getAttribute("data-reader")!==key;
      var list=wrap.querySelector("[data-catalog-list]");
      if(list)list.hidden=true;
    });
  }
  for(var back of document.querySelectorAll("[data-catalog-back]")){
    back.addEventListener("click",function(){
      var wrap=back.closest("[data-catalog]");
      if(!wrap)return;
      for(var reader of wrap.querySelectorAll("[data-reader]"))reader.hidden=true;
      var list=wrap.querySelector("[data-catalog-list]");
      if(list)list.hidden=false;
    });
  }
  ${dispatch ? `
  var entryOverlay=document.getElementById("entryOverlay");
  function closeEntry(){ if(!entryOverlay)return; entryOverlay.hidden=true; entryOverlay.classList.remove("open"); document.body.style.overflow=""; }
  for(var opener of document.querySelectorAll("[data-entry-open]")){
    opener.addEventListener("click",function(){
      if(!entryOverlay)return;
      var id=this.getAttribute("data-entry-open");
      for(var sheet of entryOverlay.querySelectorAll("[data-entry-sheet]"))
        sheet.hidden=sheet.getAttribute("data-entry-sheet")!==id;
      entryOverlay.hidden=false; entryOverlay.classList.add("open");
      document.body.style.overflow="hidden";
      var close=entryOverlay.querySelector("[data-entry-close]"); if(close)close.focus();
    });
  }
  if(entryOverlay){
    entryOverlay.addEventListener("click",function(e){ if(e.target===entryOverlay)closeEntry(); });
    var closeBtn=entryOverlay.querySelector("[data-entry-close]");
    if(closeBtn)closeBtn.addEventListener("click",closeEntry);
    document.addEventListener("keydown",function(e){ if(e.key==="Escape")closeEntry(); });
    for(var copyBtn of entryOverlay.querySelectorAll("[data-copy-request]")){
      copyBtn.addEventListener("click",function(){
        var box=this.closest("[data-entry-sheet]").querySelector("[data-request-box]");
        if(box&&navigator.clipboard)navigator.clipboard.writeText(box.value);
        this.textContent="copied";
      });
    }
  }
  for(var form of document.querySelectorAll(".dispatch-form")){
    (function(form){
      var msg=form.querySelector(".dispatch-msg");
      form.addEventListener("submit",async function(event){
        event.preventDefault();
        var confirmBox=form.querySelector(".dispatch-confirm");
        if(confirmBox&&confirmBox.hidden){confirmBox.hidden=false;return;}
        if(confirmBox)confirmBox.hidden=true;
        var instruction=form.querySelector("[name=instruction]").value.trim();
        if(!instruction)return;
        msg.textContent="dispatching…";
        try{
          var res=await fetch("/api/dispatch",{method:"POST",
            headers:{"content-type":"application/json"},
            body:JSON.stringify({task_id:form.dataset.taskId,instruction})});
          var data=await res.json().catch(function(){return{};});
          msg.textContent=res.ok?"dispatched — polling for the result"
            :"dispatch failed: "+(data.error||res.status);
          if(res.ok){
            var polls=0;
            var timer=setInterval(async function(){
              polls++;
              try{
                var r2=await fetch("/api/dispatch-status?task_id="+encodeURIComponent(form.dataset.taskId));
                var d2=await r2.json().catch(function(){return{};});
                var dd=d2.dispatch||{};
                if(dd.state)msg.textContent="dispatch state: "+dd.state+(dd.report?" — "+dd.report:"");
                if(dd.state==="done"||dd.state==="error"||polls>=40)clearInterval(timer);
              }catch{ if(polls>=40)clearInterval(timer); }
            },15000);
          }
        }catch{msg.textContent="dispatch failed: network";}
      });
      var sendBtn=form.querySelector(".dispatch-send");
      if(sendBtn)sendBtn.addEventListener("click",function(){form.requestSubmit();});
      var cancelBtn=form.querySelector(".dispatch-cancel");
      if(cancelBtn)cancelBtn.addEventListener("click",function(){form.querySelector(".dispatch-confirm").hidden=true;});
      form.querySelector(".dispatch-status").addEventListener("click",async function(){
        try{
          var res=await fetch("/api/dispatch-status?task_id="+encodeURIComponent(form.dataset.taskId));
          var data=await res.json().catch(function(){return{};});
          var d=data.dispatch||{};
          msg.textContent=res.ok
            ?"dispatch state: "+(d.state||"none")+(d.report?" — "+d.report:"")
            :"status failed: "+(data.error||res.status);
        }catch{msg.textContent="status failed: network";}
      });
    })(form);
  }
  ` : ""}
})();
`.trim();
  }

  // clean dashboard page: units + dispatch only. builder lives at
  // /builder (session-gated) so the dashboard surface stays a dashboard.
  async function dashboardPage(actor, origin = "") {
    const instance = actor.instance;
    const tasks = await listTasks(actor);
    const rendered = await renderSection(instance, tasks, "authed");
    const { definition } = themeOf(instance);
    const hub = definition.structure === "hub";
    const selector = hub && definition.chrome?.selector;
    const header = hub
      ? hubTopbarHtml({ authed: true, publicView: instance.publicView, username: instance.username }) +
        hubIntroHtml(instance, definition, { pet: true })
      : `<h1>${escapeHtml(instance.username)} dashboard</h1>
<p>
<span class="chip">${instance.encrypted ? "▣ encrypted" : "□ unencrypted"}</span>
<span class="chip">${instance.publicView ? "◎ public view on" : "◉ public view off"}</span>
<a class="chip" href="/builder">▦ builder</a>
${instance.publicView ? `<a class="chip" href="/view/${escapeHtml(instance.username)}">◎ public view</a>` : ""}
</p>`;
    const footer = hub
      ? `<footer><span class="chip">${instance.encrypted ? "▣ encrypted" : "□ unencrypted"}</span>` +
        `<span class="chip">${instance.publicView ? "◎ public view on" : "◉ public view off"}</span>` +
        `<span>a snapshot of your day · rendered from the grammar doc</span></footer>`
      : `<form method="post" action="/logout"><p><button type="submit">log out</button></p></form>`;
    return `<!doctype html>
<html lang="en"${hub ? ' data-theme="hub" data-palette="" data-font="gohu"' : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(instance.grammarDoc?.title || instance.username + " dashboard")}</title>
${ogHead(origin, "dashboard grammar", "a dashboard is a document: units, builder, templates, mcp, split-field encryption.")}
${themeHeadHtml(definition, { selector })}
${pageStyleHtml(definition)}</head>
<body ${bodyAttrs(definition)}><main>
${header}
<section id="dashboard">${rendered}</section>
${footer}
${selector ? selectorSheetHtml() : ""}
${hub ? customizeSheetHtml() : ""}
<script>
${dashboardClientScript()}
${selector ? selectorScript() : ""}
${hub ? customizeScript() : ""}
</script>
</main></body></html>`;
  }

  // ----- visual theme editor -----
  // basic but competent: token controls generated from the theme
  // definition (base + custom tokens, custom token types),
  // typography, component bindings, layout/chrome, live preview
  // through POST /api/theme/preview (server compiles the css, one
  // compiler), save/apply through PUT /api/theme, export/import of
  // the definition json. mcp theme tools are specced and deferred
  // until this editor is competent; agents use export/import + the
  // wiring api meanwhile.

  function themeEditorHtml(instance) {
    return `
<h2 id="theme-editor">theme</h2>
<p class="muted">visual style is part of your dashboard document. edit tokens,
typography, and component bindings; preview is live on the dashboard above.
your own tokens and token types live in your namespace
(<strong>${escapeHtml(instance.username)}:…</strong>) — you are not locked into
the base token names. values are validated per type; arbitrary css is refused.</p>
<p id="theme-current" class="muted" role="status"></p>
<div class="row">
<div><label for="theme-start">start from</label>
<select id="theme-start"><option value="">current saved theme</option>
<option value="default">default (built-in)</option>
<option value="hub">hub (built-in)</option></select></div>
<button id="theme-load-start" type="button">load as draft</button>
<button id="theme-apply-builtin" type="button">apply built-in directly</button>
</div>
<div class="row">
<div><label for="theme-name">theme name (slug)</label><input id="theme-name"></div>
<div><label for="theme-title">title</label><input id="theme-title"></div>
<div><label for="theme-structure">structure</label>
<select id="theme-structure"><option value="default">default</option><option value="hub">hub</option></select></div>
</div>
<label><input id="theme-chrome-pet" type="checkbox" style="width:auto;min-height:auto"> pet in the header</label>
<label><input id="theme-chrome-selector" type="checkbox" style="width:auto;min-height:auto">
casu catalogue selector on the dashboard (catalogue picks override token colours while this is on; turn it off to make token edits govern)</label>
<div class="row">
<div><label for="theme-subtitle">subtitle</label><input id="theme-subtitle"></div>
<div><label for="theme-rail">rail units (comma-separated unit ids)</label><input id="theme-rail"></div>
<div><label for="theme-wide">wide units (comma-separated unit ids)</label><input id="theme-wide"></div>
</div>

<h3>tokens</h3>
<div id="theme-tokens"></div>
<h4>add your own token</h4>
<div class="row">
<div><label for="theme-new-token-name">name (${escapeHtml(instance.username)}:…)</label>
<input id="theme-new-token-name" placeholder="accent-glow"></div>
<div><label for="theme-new-token-type">type</label><select id="theme-new-token-type"></select></div>
<div><label for="theme-new-token-value">value</label><input id="theme-new-token-value"></div>
<button id="theme-add-token" type="button">add token</button>
</div>

<h3>your token types</h3>
<div id="theme-token-types"></div>
<h4>add a token type</h4>
<div class="row">
<div><label for="theme-new-type-name">name (${escapeHtml(instance.username)}:…)</label>
<input id="theme-new-type-name" placeholder="soft-shadow"></div>
<div><label for="theme-new-type-value">value type</label><select id="theme-new-type-value"></select></div>
<div><label for="theme-new-type-values">enum values (comma-separated, enum only)</label>
<input id="theme-new-type-values"></div>
<div><label for="theme-new-type-default">default</label><input id="theme-new-type-default"></div>
<div><label for="theme-new-type-fallback">fallback</label><input id="theme-new-type-fallback"></div>
<button id="theme-add-type" type="button">add token type</button>
</div>

<h3>typography</h3>
<div class="row">
<div><label for="theme-typo-font">font (token name or stack)</label><input id="theme-typo-font"></div>
<div><label for="theme-typo-heading-font">heading font</label><input id="theme-typo-heading-font"></div>
<div><label for="theme-typo-size">base size</label><input id="theme-typo-size"></div>
<div><label for="theme-typo-line">line height</label><input id="theme-typo-line" type="number" step="0.05" min="0.8" max="3"></div>
<div><label for="theme-typo-button-case">button case</label>
<select id="theme-typo-button-case"><option>none</option><option>uppercase</option><option>lowercase</option><option>capitalize</option></select></div>
<div><label for="theme-typo-heading-case">heading case</label>
<select id="theme-typo-heading-case"><option>none</option><option>uppercase</option><option>lowercase</option><option>capitalize</option></select></div>
</div>

<h3>component bindings</h3>
<div id="theme-bindings"></div>
<div class="row">
<div><label for="theme-new-binding-slot">component</label><select id="theme-new-binding-slot"></select></div>
<div><label for="theme-new-binding-property">property</label><select id="theme-new-binding-property"></select></div>
<div><label for="theme-new-binding-token">token</label><select id="theme-new-binding-token"></select></div>
<button id="theme-add-binding" type="button">add binding</button>
</div>

<h3>save / export / import</h3>
<p id="theme-msg" role="status" class="muted"></p>
<div class="row">
<button id="theme-save" type="button" class="primary">save + apply theme</button>
<button id="theme-export" type="button">export definition</button>
<button id="theme-import" type="button">import definition as draft</button>
</div>
<label for="theme-json">theme definition json (export / import)</label>
<textarea id="theme-json" rows="10"></textarea>
`;
  }

  function themeEditorScript() {
    return `
(function(){
  var state=null, catalogue=null, username="", savedTheme=null, previewTimer=null;
  var $=function(id){return document.getElementById(id);};
  var msg=function(t){$("theme-msg").textContent=t;};
  var clone=function(v){return JSON.parse(JSON.stringify(v));};
  function el(tag,text,className){
    var node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(className)node.className=className;
    return node;
  }
  function tokenTypeOf(name){
    var entry=state.tokens[name];
    if(entry&&entry.type)return entry.type;
    return catalogue.baseTokens[name]?catalogue.baseTokens[name].type:"string";
  }
  function resolvedTokens(){
    var out={};
    for(var name in catalogue.baseTokens)
      out[name]={type:catalogue.baseTokens[name].type,value:catalogue.baseTokens[name].default,
        description:catalogue.baseTokens[name].description,base:true};
    for(var custom in state.tokens){
      var entry=state.tokens[custom];
      if(typeof entry==="string"||typeof entry==="number")entry={type:tokenTypeOf(custom),value:entry};
      out[custom]={type:entry.type,value:entry.ref?("(ref: "+entry.ref+")"):entry.value,
        description:entry.description||"",base:!!catalogue.baseTokens[custom]};
    }
    return out;
  }
  function collectMeta(){
    state.name=$("theme-name").value.trim()||state.name;
    var title=$("theme-title").value.trim();
    if(title)state.title=title;else delete state.title;
    state.structure=$("theme-structure").value;
    state.chrome=state.chrome||{};
    state.chrome.pet=$("theme-chrome-pet").checked;
    state.chrome.selector=$("theme-chrome-selector").checked;
    var subtitle=$("theme-subtitle").value.trim();
    if(subtitle)state.chrome.subtitle=subtitle;else delete state.chrome.subtitle;
    var split=function(id){return $(id).value.split(",").map(function(x){return x.trim();}).filter(Boolean);};
    state.layout={railUnits:split("theme-rail"),wideUnits:split("theme-wide")};
    state.typography=state.typography||{};
    var typo={fontFamily:"theme-typo-font",headingFontFamily:"theme-typo-heading-font",
      baseSize:"theme-typo-size"};
    for(var field in typo){
      var v=$(typo[field]).value.trim();
      if(v)state.typography[field]=v;else delete state.typography[field];
    }
    var line=Number($("theme-typo-line").value);
    if(Number.isFinite(line)&&line>0)state.typography.lineHeight=line;
    state.typography.buttonCase=$("theme-typo-button-case").value;
    state.typography.headingCase=$("theme-typo-heading-case").value;
    return state;
  }
  function schedulePreview(){
    collectMeta();
    clearTimeout(previewTimer);
    previewTimer=setTimeout(preview,300);
  }
  async function preview(){
    try{
      var data=await api("/api/theme/preview",{method:"POST",
        body:JSON.stringify({definition:collectMeta()})});
      $("theme-preview-style").textContent=data.css;
      var root=document.querySelector("#theme-preview .dg");
      if(root)root.className="dg dg-theme-"+data.definition.name+" dg-structure-"+data.definition.structure;
      document.body.className="theme-"+data.definition.structure;
      msg(data.warnings&&data.warnings.length
        ?"preview: "+data.warnings.join("; ")
        :"preview live — save to apply for real");
    }catch(err){
      msg("preview refused: "+String(err.message||err)+" (last good preview stays)");
    }
  }
  function renderTokens(){
    var tokens=resolvedTokens();
    var list=$("theme-tokens");
    list.replaceChildren(...Object.keys(tokens).sort().map(function(name){
      var spec=tokens[name];
      var card=el("div",null,"card");
      card.append(el("strong",name),el("span"," "+spec.type,"chip"),
        el("span",spec.base?" base":" yours","chip"));
      if(spec.description)card.append(el("div",spec.description,"muted"));
      var row=el("div",null,"row token-row");
      var input=el("input");input.value=spec.value==null?"":String(spec.value);
      input.setAttribute("aria-label","value for token "+name);
      input.addEventListener("input",function(){
        state.tokens[name]={type:spec.type,value:input.value,
          description:spec.description||undefined};
        if(color&&/^#[0-9a-f]{6}$/i.test(input.value))color.value=input.value;
        schedulePreview();
      });
      var color=null;
      if(spec.type==="color"&&/^#[0-9a-f]{6}$/i.test(String(spec.value))){
        color=el("input");color.type="color";color.value=spec.value;
        color.style.width="64px";color.style.flex="0 0 64px";
        color.setAttribute("aria-label","colour picker for "+name);
        color.addEventListener("input",function(){
          input.value=color.value;
          input.dispatchEvent(new Event("input"));
        });
        row.append(color);
      }
      row.append(input);
      if(!spec.base){
        var remove=el("button","remove token");
        remove.addEventListener("click",function(){
          delete state.tokens[name];renderAll();schedulePreview();
        });
        row.append(remove);
      }
      card.append(row);
      return card;
    }));
    var typeSelect=$("theme-new-token-type");
    var types=catalogue.primitiveTypes.concat(Object.keys(state.tokenTypes||{}));
    typeSelect.replaceChildren(...types.map(function(t){
      var o=el("option",t);o.value=t;return o;
    }));
    var tokenSelect=$("theme-new-binding-token");
    tokenSelect.replaceChildren(...Object.keys(tokens).sort().map(function(name){
      var o=el("option",name);o.value=name;return o;
    }));
  }
  function renderTokenTypes(){
    var list=$("theme-token-types");
    var names=Object.keys(state.tokenTypes||{});
    if(!names.length){
      list.replaceChildren(el("p","no custom token types yet — add one below and tokens can use it.","muted"));
    }else{
      list.replaceChildren(...names.sort().map(function(name){
        var def=state.tokenTypes[name];
        var card=el("div",null,"card");
        card.append(el("strong",name),el("span"," "+def.valueType,"chip"));
        if(def.description)card.append(el("div",def.description,"muted"));
        var row=el("div",null,"row");
        var fields=[["values","enum values (comma-separated)",
            Array.isArray(def.values)?def.values.join(", "):""],
          ["min","min",def.min==null?"":def.min],["max","max",def.max==null?"":def.max],
          ["default","default",def.default==null?"":def.default],
          ["fallback","fallback",def.fallback==null?"":def.fallback],
          ["description","description",def.description||""]];
        for(var pair of fields){
          (function(field,label,value){
            var wrap=el("div");
            wrap.append(el("label",label));
            var input=el("input");input.value=value;
            input.addEventListener("input",function(){
              var v=input.value.trim();
              if(field==="values"){
                if(v)def.values=v.split(",").map(function(x){return x.trim();}).filter(Boolean);
                else delete def.values;
              }else if(field==="min"||field==="max"){
                if(v)def[field]=Number(v);else delete def[field];
              }else{
                if(v)def[field]=v;else delete def[field];
              }
              schedulePreview();
            });
            wrap.append(input);row.append(wrap);
          })(pair[0],pair[1],pair[2]);
        }
        var remove=el("button","remove type");
        remove.addEventListener("click",function(){
          delete state.tokenTypes[name];renderAll();schedulePreview();
        });
        row.append(remove);
        card.append(row);
        return card;
      }));
    }
    var valueSelect=$("theme-new-type-value");
    valueSelect.replaceChildren(...catalogue.primitiveTypes.map(function(t){
      var o=el("option",t);o.value=t;return o;
    }));
  }
  function renderBindings(){
    var list=$("theme-bindings");
    var rows=[];
    for(var slot in state.components||{}){
      for(var property in state.components[slot]){
        (function(slot,property){
          var binding=state.components[slot][property];
          var shown=typeof binding==="string"?binding
            :binding.token?binding.token:("value: "+binding.value);
          var card=el("div",null,"card");
          card.append(el("strong",slot+"."+property),
            el("span"," → "+shown,"chip"));
          var remove=el("button","remove binding");
          remove.addEventListener("click",function(){
            delete state.components[slot][property];
            renderBindings();schedulePreview();
          });
          card.append(remove);
          rows.push(card);
        })(slot,property);
      }
    }
    list.replaceChildren(...(rows.length?rows:
      [el("p","no component bindings — tokens still drive the base surfaces.","muted")]));
    var slotSelect=$("theme-new-binding-slot");
    slotSelect.replaceChildren(...Object.keys(catalogue.componentSlots).map(function(slot){
      var o=el("option",slot+" — "+catalogue.componentSlots[slot].label);
      o.value=slot;return o;
    }));
    renderBindingProperties();
  }
  function renderBindingProperties(){
    var slot=$("theme-new-binding-slot").value;
    var props=slot&&catalogue.componentSlots[slot]
      ?Object.keys(catalogue.componentSlots[slot].properties):[];
    $("theme-new-binding-property").replaceChildren(...props.map(function(p){
      var o=el("option",p);o.value=p;return o;
    }));
  }
  function renderMeta(){
    $("theme-name").value=state.name||"";
    $("theme-title").value=state.title||"";
    $("theme-structure").value=state.structure||"default";
    $("theme-chrome-pet").checked=!!(state.chrome&&state.chrome.pet);
    $("theme-chrome-selector").checked=!!(state.chrome&&state.chrome.selector);
    $("theme-subtitle").value=(state.chrome&&state.chrome.subtitle)||"";
    $("theme-rail").value=((state.layout&&state.layout.railUnits)||[]).join(", ");
    $("theme-wide").value=((state.layout&&state.layout.wideUnits)||[]).join(", ");
    var typo=state.typography||{};
    var refText=function(ref){return !ref?"":typeof ref==="string"?ref:ref.token||ref.value||"";};
    $("theme-typo-font").value=refText(typo.fontFamily);
    $("theme-typo-heading-font").value=refText(typo.headingFontFamily);
    $("theme-typo-size").value=refText(typo.baseSize);
    $("theme-typo-line").value=typo.lineHeight||"";
    $("theme-typo-button-case").value=typo.buttonCase||"none";
    $("theme-typo-heading-case").value=typo.headingCase||"none";
  }
  function renderAll(){renderMeta();renderTokens();renderTokenTypes();renderBindings();}
  async function refreshTheme(){
    var data=await api("/api/theme");
    catalogue=data.catalogue;username=data.username;
    savedTheme=data.theme;
    state=clone(data.definition);
    $("theme-current").textContent="saved theme: "+data.definition.name+
      " ("+data.definition.structure+" structure"+
      (data.builtin?", built-in "+data.builtin:"")+")";
    renderAll();
  }
  for(var id of ["theme-name","theme-title","theme-structure","theme-chrome-pet",
      "theme-chrome-selector","theme-subtitle","theme-rail","theme-wide",
      "theme-typo-font","theme-typo-heading-font","theme-typo-size",
      "theme-typo-line","theme-typo-button-case","theme-typo-heading-case"]){
    $(id).addEventListener("input",schedulePreview);
    $(id).addEventListener("change",schedulePreview);
  }
  $("theme-new-binding-slot").addEventListener("change",renderBindingProperties);
  $("theme-load-start").addEventListener("click",async function(){
    var start=$("theme-start").value;
    if(!start){await refreshTheme();msg("draft reset to the saved theme");return;}
    var data=await api("/api/theme");
    catalogue=data.catalogue;
    state=clone(data.builtins[start]);
    if(start==="hub"||start==="default")state.name=start+"-custom";
    renderAll();schedulePreview();
    msg("draft loaded from built-in "+start+" — save to apply it as your theme");
  });
  $("theme-apply-builtin").addEventListener("click",async function(){
    var start=$("theme-start").value;
    if(!start){msg("pick a built-in first");return;}
    try{
      await api("/api/theme",{method:"PUT",body:JSON.stringify({theme:start})});
      msg("built-in "+start+" applied — reloading");
      location.reload();
    }catch(err){msg(String(err.message||err));}
  });
  $("theme-add-token").addEventListener("click",function(){
    var suffix=$("theme-new-token-name").value.trim();
    if(!suffix){msg("name the token first");return;}
    var name=suffix.includes(":")?suffix:username+":"+suffix;
    state.tokens[name]={type:$("theme-new-token-type").value,
      value:$("theme-new-token-value").value};
    renderAll();schedulePreview();
  });
  $("theme-add-type").addEventListener("click",function(){
    var suffix=$("theme-new-type-name").value.trim();
    if(!suffix){msg("name the token type first");return;}
    var name=suffix.includes(":")?suffix:username+":"+suffix;
    var def={valueType:$("theme-new-type-value").value};
    var values=$("theme-new-type-values").value.trim();
    if(values)def.values=values.split(",").map(function(x){return x.trim();}).filter(Boolean);
    var dflt=$("theme-new-type-default").value.trim();
    if(dflt)def.default=dflt;
    var fb=$("theme-new-type-fallback").value.trim();
    if(fb)def.fallback=fb;
    state.tokenTypes=state.tokenTypes||{};
    state.tokenTypes[name]=def;
    renderAll();schedulePreview();
  });
  $("theme-add-binding").addEventListener("click",function(){
    var slot=$("theme-new-binding-slot").value;
    var property=$("theme-new-binding-property").value;
    var token=$("theme-new-binding-token").value;
    if(!slot||!property||!token){msg("pick component, property, and token");return;}
    state.components=state.components||{};
    state.components[slot]=state.components[slot]||{};
    state.components[slot][property]=token;
    renderBindings();schedulePreview();
  });
  $("theme-save").addEventListener("click",async function(){
    try{
      var data=await api("/api/theme",{method:"PUT",
        body:JSON.stringify({definition:collectMeta()})});
      msg("theme saved: "+data.definition.name+" — reloading");
      location.reload();
    }catch(err){msg("save refused: "+String(err.message||err));}
  });
  $("theme-export").addEventListener("click",function(){
    $("theme-json").value=JSON.stringify(collectMeta(),null,2);
    msg("definition exported above — it also travels inside the dashboard doc export");
  });
  $("theme-import").addEventListener("click",function(){
    try{
      state=JSON.parse($("theme-json").value);
      renderAll();schedulePreview();
      msg("imported as draft — preview above, save to apply");
    }catch(err){msg("import refused: "+String(err.message||err));}
  });
  refreshTheme().catch(function(err){msg(String(err.message||err));});
})();
`.trim();
  }


  async function builderPage(actor, origin = "") {
    const instance = actor.instance;
    const tasks = await listTasks(actor);
    const rendered = await renderSection(instance, tasks, "authed");
    const { definition } = themeOf(instance);
    const hub = definition.structure === "hub";
    const header = hub
      ? hubTopbarHtml({ authed: true, builder: true }) +
        hubIntroHtml(instance, definition, { title: `${instance.username} builder` })
      : `<h1>${escapeHtml(instance.username)} builder</h1>
<p>
<span class="chip">${instance.encrypted ? "▣ encrypted" : "□ unencrypted"}</span>
<span class="chip">${instance.publicView ? "◎ public view on" : "◉ public view off"}</span>
<a class="chip" href="/">▸ dashboard</a>
</p>`;
    return `<!doctype html>
<html lang="en"${hub ? ' data-theme="hub" data-palette="" data-font="gohu"' : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(instance.username)} builder</title>
${ogHead(origin, "dashboard grammar", "a dashboard is a document: units, builder, templates, mcp, split-field encryption.")}
${themeHeadHtml(definition)}
${pageStyleHtml(definition)}</head>
<body ${bodyAttrs(definition)}><main>
${header}
<nav class="builder-nav" aria-label="builder sections">
<a class="btn" href="#account">account / passkey</a><a class="btn" href="#units-heading">units</a>
<a class="btn" href="#theme-editor">theme</a><a class="btn" href="#providers-heading">providers</a>
<a class="btn" href="#tokens-heading">tokens</a><a class="btn" href="#audit-heading">audit</a></nav>
<section id="account" class="account-card"><h2>account / passkey</h2>
<p class="muted">enroll a passkey on this device, then use-passkey on the login page signs in with it. passcode stays as fallback${instance.encrypted ? "; a passkey session does not unlock encrypted content yet" : ""}.</p>
<p id="passkey-state" class="muted" role="status"></p>
<p><button id="enroll-passkey" type="button" class="primary">enroll passkey on this device</button></p>
<div id="passkey-list"></div>
<form id="change-passcode-form">
<label for="new-passcode">new passcode (sets the local verifier)</label>
<input id="new-passcode" name="passcode" type="password" autocomplete="new-password" required minlength="8">
<p><button type="submit">change passcode</button></p></form>
<label><input id="auth-bridge" type="checkbox" style="width:auto;min-height:auto" ${instance.authBridge?.enabled ? "checked" : ""}>
auth bridge on (existing dashboard passcode also logs in here)</label></section>
<details class="builder-preview"><summary>dashboard preview (distinct from builder controls)</summary>
<div id="theme-preview"><section id="dashboard">${rendered}</section></div></details>
<style id="theme-preview-style"></style>

${themeEditorHtml(instance)}

<h2 id="providers-heading">providers</h2>
<p class="muted">data sources for unit bindings. credentials are references only
(server-env name, oauth/vault/passkey ceremony) — never paste a password or token here.</p>
<div id="provider-list"></div>

<h2>add task</h2>
<form id="task-form">
<label for="task-title">title</label><input id="task-title" name="title" required>
<label for="task-body">body</label><textarea id="task-body" name="body"></textarea>
<label for="task-notes">notes</label><textarea id="task-notes" name="notes"></textarea>
<div class="row">
<div><label for="task-status">status</label>
<select id="task-status" name="status"><option>open</option><option>doing</option><option>done</option><option>blocked</option></select></div>
<div><label for="task-priority">priority</label>
<select id="task-priority" name="priority"><option>normal</option><option>high</option><option>low</option></select></div>
</div>
<div class="row">
<div><label for="task-group">group</label><input id="task-group" name="group"></div>
<div><label for="task-due">due</label><input id="task-due" name="due" type="date"></div>
</div>
<p><button class="primary" type="submit">add task</button></p>
</form>
<div id="task-list"></div>

<h2 id="units-heading">builder</h2>
<h3>catalogue</h3>
<div id="catalogue" class="row"></div>
<h3>units</h3>
<div id="units"></div>
<h3>templates</h3>
<div id="templates" class="row"></div>
<div class="row">
<input id="save-template-name" placeholder="template name" aria-label="template name">
<button id="save-template" type="button">save template</button>
</div>
<h3>overlay components (this instance only, declarative)</h3>
<div id="overlay-list"></div>
<label for="overlay-json">add overlay component (json: id in your namespace, purpose/when/how/shadow, dataShape, delegate)</label>
<textarea id="overlay-json"></textarea>
<p><button id="overlay-add" type="button">add overlay component</button></p>
<h3>export / import</h3>
<label for="export-text">grammar doc</label>
<textarea id="export-text"></textarea>
<div class="row">
<button id="export-btn" type="button">export</button>
<button id="import-btn" type="button">import</button>
</div>
<label><input id="public-view" type="checkbox" style="width:auto;min-height:auto" ${instance.publicView ? "checked" : ""}>
public view on (anyone with the link sees metadata + counts, never decrypted content)</label>

<h2 id="tokens-heading">tokens</h2>
<form id="token-form">
<label for="token-class">token class</label>
<select id="token-class" name="class"><option value="task">task — read/write tasks</option>
<option value="wiring">wiring — declarative dashboard wiring</option></select>
<label for="token-label">label</label><input id="token-label" name="label">
<label for="token-ttl">expires in days (blank = 90, max 365)</label>
<input id="token-ttl" name="ttlDays" type="number" min="1" max="365" inputmode="numeric">
<p><button class="primary" type="submit">mint token</button></p>
</form>
<div id="token-once"></div>
<div id="token-list"></div>

<h2>what the host can see</h2>
<p>plaintext on the host: task status, priority, due date, group, timestamps, dashboard layout, token labels/scopes, audit entries. ${instance.encrypted ? "encrypted, host cannot read: task titles, bodies, notes." : "this instance is unencrypted by config: task titles, bodies, notes are plaintext."}</p>

<h2 id="audit-heading">audit</h2>
<div id="audit-list"></div>

<form method="post" action="/logout"><p><button type="submit">log out</button></p></form>
<p id="msg" role="status" class="muted"></p>
<script>
const msg = (t) => { document.getElementById("msg").textContent = t; };
const api = async (path, options = {}) => {
  const res = await fetch(path, {headers: {"content-type":"application/json"}, ...options});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("request failed: " + res.status));
  return data;
};
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const statusMark = {open:"○ open", doing:"◐ doing", done:"● done", blocked:"■ blocked"};
const priorityMark = {high:"▲ high", normal:"● normal", low:"▽ low"};

async function refreshTasks() {
  const {tasks} = await api("/api/tasks");
  const list = document.getElementById("task-list");
  list.replaceChildren(...tasks.map((t) => {
    const card = el("div", null, "card");
    card.append(el("span", statusMark[t.status] || t.status, "chip"),
      el("span", priorityMark[t.priority] || t.priority, "chip"));
    if (t.group) card.append(el("span", "▸ group: " + t.group, "chip"));
    if (t.due) card.append(el("span", "due " + t.due, "chip"));
    card.append(el("div", t.content ? t.content.title : "▣ encrypted content"));
    if (t.content && t.content.body) card.append(el("div", t.content.body, "muted"));
    if (t.status !== "done") {
      const done = el("button", "mark done");
      done.addEventListener("click", async () => {
        await api("/api/tasks/" + t.id, {method:"PATCH", body: JSON.stringify({status:"done"})});
        refreshTasks(); refreshAudit();
      });
      card.append(done);
    }
    return card;
  }));
}

async function refreshBuilder() {
  const [{components}, {templates}, {units}] = await Promise.all([
    api("/api/catalogue"), api("/api/templates"), api("/api/units"),
  ]);
  const cat = document.getElementById("catalogue");
  cat.replaceChildren(...(components.length ? components.map((c) => {
    const b = el("button", "+ " + (c.label || c.name || c.id));
    b.addEventListener("click", async () => {
      await api("/api/units", {method:"POST", body: JSON.stringify({componentId: c.id})});
      msg("unit added"); refreshBuilder(); refreshAudit();
    });
    return b;
  }) : [el("p", "catalogue is empty right now.", "muted")]));

  const tpl = document.getElementById("templates");
  tpl.replaceChildren(...(templates.length ? templates.map((t) => {
    const b = el("button", "apply " + (t.name || t.id));
    b.addEventListener("click", async () => {
      await api("/api/templates/apply", {method:"POST", body: JSON.stringify({templateId: t.id})});
      msg("template applied — reload to see the dashboard"); refreshBuilder(); refreshAudit();
    });
    return b;
  }) : [el("p", "no templates yet.", "muted")]));

  const list = document.getElementById("units");
  list.replaceChildren(...units.map((u, index) => {
    const card = el("div", null, "card");
    card.append(el("strong", u.title || u.component || "unit"));
    card.append(el("span", "▦ " + (u.component || ""), "chip"));
    if (u.paneId) card.append(el("span", "pane: " + u.paneId, "chip"));
    const binding = el("input"); binding.value = u.binding || "";
    binding.setAttribute("aria-label", "binding source name");
    const settings = el("textarea"); settings.value = JSON.stringify(u.settings || {}, null, 2);
    settings.setAttribute("aria-label", "settings json");
    card.append(el("label", "binding (declarative source name, e.g. tasks:needs-you)"), binding,
      el("label", "settings (json)"), settings);
    const row = el("div", null, "row");
    const save = el("button", "save binding + settings");
    save.addEventListener("click", async () => {
      try {
        await api("/api/units/" + u.id + "/binding", {method:"PUT", body: JSON.stringify({binding: binding.value.trim()})});
        await api("/api/units/" + u.id + "/settings", {method:"PUT", body: JSON.stringify({settings: JSON.parse(settings.value)})});
        msg("unit saved"); refreshAudit();
      } catch (err) { msg(String(err.message || err)); }
    });
    const up = el("button", "↑ up");
    up.disabled = index === 0;
    up.addEventListener("click", async () => {
      const order = units.map((x) => x.id);
      [order[index - 1], order[index]] = [order[index], order[index - 1]];
      await api("/api/units/reorder", {method:"POST", body: JSON.stringify({order})});
      refreshBuilder(); refreshAudit();
    });
    const down = el("button", "↓ down");
    down.disabled = index === units.length - 1;
    down.addEventListener("click", async () => {
      const order = units.map((x) => x.id);
      [order[index + 1], order[index]] = [order[index], order[index + 1]];
      await api("/api/units/reorder", {method:"POST", body: JSON.stringify({order})});
      refreshBuilder(); refreshAudit();
    });
    const remove = el("button", "remove");
    remove.addEventListener("click", async () => {
      await api("/api/units/" + u.id, {method:"DELETE"});
      msg("unit removed"); refreshBuilder(); refreshAudit();
    });
    row.append(save, up, down, remove);
    card.append(row);
    return card;
  }));
}

async function refreshTokens() {
  const {tokens} = await api("/api/tokens");
  const list = document.getElementById("token-list");
  list.replaceChildren(...tokens.map((t) => {
    const card = el("div", null, "card");
    card.append(el("span", t.class === "task" ? "◆ task" : "◇ wiring", "chip"),
      el("span", t.revokedAt ? "✕ revoked" : t.expired ? "⌛ expired" : "✓ active", "chip"),
      el("span", t.label || "(no label)"));
    if (t.expiresAt) card.append(el("span", "expires " + t.expiresAt.slice(0, 10), "chip"));
    if (!t.revokedAt) {
      const rotate = el("button", "rotate");
      rotate.addEventListener("click", async () => {
        const data = await api("/api/tokens/" + t.id + "/rotate", {method:"POST", body: "{}"});
        const box = document.getElementById("token-once");
        const label = el("label", "rotated token value — shown once, copy it now");
        const input = el("input"); input.value = data.token; input.readOnly = true;
        box.replaceChildren(label, input);
        refreshTokens(); refreshAudit();
      });
      card.append(rotate);
      const revoke = el("button", "revoke");
      revoke.addEventListener("click", async () => {
        await api("/api/tokens/" + t.id, {method:"DELETE"});
        refreshTokens(); refreshAudit();
      });
      card.append(revoke);
    }
    return card;
  }));
}

async function refreshAudit() {
  const {audit} = await api("/api/audit");
  const list = document.getElementById("audit-list");
  const ul = el("ul");
  for (const entry of audit.slice(-50).reverse()) {
    ul.append(el("li", entry.ts + " — " + entry.actor + " — " + entry.action));
  }
  list.replaceChildren(ul);
}

document.getElementById("task-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  await api("/api/tasks", {method:"POST", body: JSON.stringify(Object.fromEntries(form))});
  event.target.reset(); refreshTasks(); refreshAudit();
});
document.getElementById("token-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = Object.fromEntries(new FormData(event.target));
  if (!form.ttlDays) delete form.ttlDays;
  const data = await api("/api/tokens", {method:"POST", body: JSON.stringify(form)});
  const box = document.getElementById("token-once");
  const label = el("label", "token value — shown once, copy it now");
  const input = el("input"); input.value = data.token; input.readOnly = true;
  box.replaceChildren(label, input);
  refreshTokens(); refreshAudit();
});
document.getElementById("save-template").addEventListener("click", async () => {
  const name = document.getElementById("save-template-name").value.trim();
  if (!name) { msg("name the template first"); return; }
  await api("/api/templates/save", {method:"POST", body: JSON.stringify({name})});
  msg("template saved"); refreshBuilder(); refreshAudit();
});
document.getElementById("export-btn").addEventListener("click", async () => {
  const data = await api("/api/export");
  document.getElementById("export-text").value = JSON.stringify(
    {export: typeof data.export === "string" ? JSON.parse(data.export) : data.export, overlay: data.overlay || []}, null, 2);
});
document.getElementById("import-btn").addEventListener("click", async () => {
  try {
    await api("/api/import", {method:"POST",
      body: JSON.stringify({text: document.getElementById("export-text").value})});
    msg("imported — reload to see the dashboard"); refreshBuilder(); refreshAudit();
  } catch (err) { msg(String(err.message || err)); }
});
document.getElementById("public-view").addEventListener("change", async (event) => {
  await api("/api/public-view", {method:"POST", body: JSON.stringify({enabled: event.target.checked})});
  msg(event.target.checked ? "public view on" : "public view off"); refreshAudit();
});

async function refreshPasskeys() {
  const {passkeys} = await api("/api/passkeys");
  const list = document.getElementById("passkey-list");
  list.replaceChildren(...(passkeys.length ? passkeys.map((c) => {
    const card = el("div", null, "card");
    card.append(el("span", "⚿ passkey", "chip"),
      el("span", c.alg === -7 ? "es256" : c.alg === -257 ? "rs256" : "alg " + c.alg, "chip"),
      el("span", (c.transports || []).join(" + "), "chip"),
      el("span", c.label || c.id.slice(0, 12) + "…"));
    if (c.lastUsedAt) card.append(el("span", "last used " + c.lastUsedAt.slice(0, 10), "chip"));
    const revoke = el("button", "revoke");
    revoke.addEventListener("click", async () => {
      await api("/api/passkeys/" + encodeURIComponent(c.id), {method:"DELETE"});
      refreshPasskeys(); refreshAudit();
    });
    card.append(revoke);
    return card;
  }) : [el("p", "no passkeys enrolled yet.", "muted")]));
  document.getElementById("passkey-state").textContent =
    passkeys.length ? passkeys.length + " passkey(s) enrolled on this account." : "no passkeys enrolled yet.";
}
const b64urlToBuf = (s) => {
  const b64 = s.replaceAll("-","+").replaceAll("_","/");
  const bin = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer;
};
const bufToB64url = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
};
document.getElementById("enroll-passkey").addEventListener("click", async () => {
  try {
    const options = await api("/api/passkey/enroll/options", {method:"POST", body:"{}"});
    const credential = await navigator.credentials.create({publicKey: {
      challenge: b64urlToBuf(options.challenge),
      rp: options.rp,
      user: {...options.user, id: b64urlToBuf(options.user.id)},
      pubKeyCredParams: options.pubKeyCredParams,
      timeout: options.timeout,
      attestation: options.attestation,
      authenticatorSelection: options.authenticatorSelection,
      excludeCredentials: (options.excludeCredentials || []).map((c) => ({
        type: "public-key", id: b64urlToBuf(c.id), transports: c.transports,
      })),
    }});
    await api("/api/passkey/enroll", {method:"POST", body: JSON.stringify({credential: {
      id: credential.id,
      rawId: bufToB64url(credential.rawId),
      type: credential.type,
      response: {
        clientDataJSON: bufToB64url(credential.response.clientDataJSON),
        attestationObject: bufToB64url(credential.response.attestationObject),
        transports: credential.response.getTransports ? credential.response.getTransports() : ["internal", "hybrid"],
      },
    }})});
    msg("passkey enrolled"); refreshPasskeys(); refreshAudit();
  } catch (err) {
    msg("passkey enrollment did not work here: " + String(err.message || err));
  }
});

async function refreshOverlay() {
  const {overlay} = await api("/api/overlay");
  const list = document.getElementById("overlay-list");
  list.replaceChildren(...(overlay.length ? overlay.map((o) => {
    const card = el("div", null, "card");
    card.append(el("strong", o.id), el("span", "▦ delegate: " + o.delegate, "chip"),
      el("span", o.dataShape, "chip"), el("div", o.purpose, "muted"));
    const remove = el("button", "remove");
    remove.addEventListener("click", async () => {
      try { await api("/api/overlay/" + encodeURIComponent(o.id), {method:"DELETE"});
        msg("overlay component removed"); refreshOverlay(); refreshBuilder(); refreshAudit();
      } catch (err) { msg(String(err.message || err)); }
    });
    card.append(remove);
    return card;
  }) : [el("p", "no overlay components yet.", "muted")]));
}
document.getElementById("overlay-add").addEventListener("click", async () => {
  try {
    const component = JSON.parse(document.getElementById("overlay-json").value);
    await api("/api/overlay", {method:"POST", body: JSON.stringify({component})});
    msg("overlay component added"); refreshOverlay(); refreshBuilder(); refreshAudit();
  } catch (err) { msg(String(err.message || err)); }
});
async function refreshProviders() {
  const {providers} = await api("/api/providers");
  const list = document.getElementById("provider-list");
  list.replaceChildren(...providers.map((p) => {
    const card = el("div", null, "card");
    const st = p.instance || {};
    card.append(el("strong", p.id),
      el("span", "▸ scope: " + p.scope, "chip"),
      el("span", (st.state === "ready" ? "● " : st.state === "degraded" ? "◆ " : "▲ ") + st.state, "chip"),
      el("span", "auth: " + p.authClass, "chip"));
    card.append(el("div", "produces: " + p.produces.join(", "), "muted"));
    card.append(el("div", p.provenance, "muted"));
    if (st.credentialRef) card.append(el("div",
      "credential ref: " + st.credentialRef.kind + " / " + st.credentialRef.ref, "muted"));
    if (st.health && st.health.reason) card.append(el("div", "health: " + st.health.reason, "muted"));
    if (p.authClass !== "none") {
      const ref = el("input");
      ref.value = st.credentialRef && st.credentialRef.kind === "server-env" ? st.credentialRef.ref : "";
      ref.placeholder = "server-env var name, e.g. DASHBOARD_PRODUCER_TOKEN";
      ref.setAttribute("aria-label", "server-env credential ref for " + p.id);
      const setup = el("button", "set up (server-env ref)");
      setup.addEventListener("click", async () => {
        try {
          await api("/api/providers/" + encodeURIComponent(p.id) + "/setup", {method: "POST",
            body: JSON.stringify({credentialRef: {kind: "server-env", ref: ref.value.trim()},
              consentScope: p.scope})});
          msg("provider " + p.id + " set up"); refreshProviders(); refreshAudit();
        } catch (err) { msg(String(err.message || err)); }
      });
      card.append(ref, setup);
    }
    return card;
  }));
}
document.getElementById("change-passcode-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const passcode = document.getElementById("new-passcode").value;
  try {
    await api("/api/change-passcode", {method: "POST", body: JSON.stringify({passcode})});
    event.target.reset(); msg("passcode changed — local verifier set"); refreshAudit();
  } catch (err) { msg(String(err.message || err)); }
});
document.getElementById("auth-bridge").addEventListener("change", async (event) => {
  try {
    await api("/api/auth-bridge", {method: "POST",
      body: JSON.stringify({enabled: event.target.checked})});
    msg(event.target.checked ? "auth bridge on" : "auth bridge off"); refreshAudit();
  } catch (err) { msg(String(err.message || err)); }
});
refreshTasks(); refreshBuilder(); refreshTokens(); refreshPasskeys(); refreshAudit(); refreshOverlay(); refreshProviders();
${dashboardClientScript()}
${themeEditorScript()}
</script>
</main></body></html>`;
  }

  async function publicPage(instance, origin = "") {
    // metadata only: content is stripped before render so a local-tasks
    // binding on a public doc can show counts/status, never titles.
    const tasks = (await Promise.all(instance.tasks.map((row) =>
      presentTask(instance, row, { includeCipher: false }))))
      .map(({ content, contentCipher, ...meta }) => meta);
    const rendered = await renderSection(instance, tasks, "public");
    const { definition } = themeOf(instance);
    const hub = definition.structure === "hub";
    // public view: pet + readonly theme selector, no customize.
    const header = hub
      ? hubTopbarHtml({}) + hubIntroHtml(instance, definition, { pet: true })
      : `<h1>${escapeHtml(instance.username)} dashboard</h1>
<p><span class="chip">◎ public view</span>
<span class="chip">${instance.encrypted ? "▣ encrypted content stays encrypted" : "□ unencrypted"}</span></p>`;
    const footer = hub
      ? `<footer><span class="chip">◎ public view</span>` +
        `<span class="chip">${instance.encrypted ? "▣ encrypted content stays encrypted" : "□ unencrypted"}</span>` +
        `<span>a snapshot of your day · rendered from the grammar doc</span></footer>`
      : "";
    return `<!doctype html>
<html lang="en"${hub ? ' data-theme="hub" data-palette="" data-font="gohu"' : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(instance.grammarDoc?.title || instance.username + " dashboard")}</title>
${ogHead(origin, "dashboard grammar", "a dashboard is a document: units, builder, templates, mcp, split-field encryption.")}
${themeHeadHtml(definition, { selector: hub })}
${pageStyleHtml(definition)}</head>
<body ${bodyAttrs(definition)}><main>
${header}
<section id="dashboard">${rendered}</section>
${footer}
${hub ? selectorSheetHtml() : ""}
<script>
${dashboardClientScript({ dispatch: false })}
${hub ? selectorScript({ readonly: true }) : ""}
</script>
</main></body></html>`;
  }

  // ----- routes -----

  async function fetchHandler(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method.toUpperCase();

    try {
      if (path === "/healthz" && method === "GET") {
        return json({ ok: true, service: "dashboard-grammar", version: VERSIONS.toolsetVersion,
          ...VERSIONS,
          grammarCorePresent: core.present, instances: store.listInstances().length });
      }
      if (path === "/.deploy-token" && method === "GET") {
        const tokenPath = process.env.DEPLOY_TOKEN_FILE ||
          new URL("../.deploy-token", import.meta.url).pathname;
        if (!existsSync(tokenPath)) return new Response("no deploy token", { status: 404 });
        return new Response(readFileSync(tokenPath, "utf8"),
          { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
      }
      if ((path === "/og.png" || path === "/og-image.png") && method === "GET") {
        if (!existsSync(OG_IMAGE_PATH)) return new Response("no og image", { status: 404 });
        return new Response(readFileSync(OG_IMAGE_PATH),
          { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
      }
      if (path === "/pet.js" && method === "GET") {
        if (!existsSync(PET_JS_PATH)) return new Response("no pet", { status: 404 });
        return new Response(readFileSync(PET_JS_PATH, "utf8"),
          { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300" } });
      }
      if (path === "/theme-catalogue.css" && method === "GET") {
        if (!existsSync(THEME_CATALOGUE_PATH)) return new Response("no catalogue", { status: 404 });
        return new Response(readFileSync(THEME_CATALOGUE_PATH, "utf8"),
          { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" } });
      }
      if (path === "/login" && method === "GET") return html(loginPage("", originFor(url, req)));

      if (path === "/login" && method === "POST") {
        const body = await readBody(req);
        const username = String(body.username || "").trim();
        const passcode = String(body.passcode || "");
        const fail = loginFails.get(username.toLowerCase());
        if (fail && fail.until > Date.now()) {
          return json({ error: "too many failed logins, wait a bit" }, 429);
        }
        const instance = store.getByUsername(username);
        let ok = instance && await verifyPasscode(passcode, instance.passcodeVerifier);
        let viaBridge = false;
        // auth bridge (no-lockout): when the local verifier fails and the
        // instance has a bridge configured, verify server-side against the
        // existing dashboard api. same rate limit as local login (the
        // failure counter below covers bridge failures too). unencrypted
        // instances only — a bridge cannot unwrap an instance key.
        if (!ok && instance && !instance.encrypted && instance.authBridge?.enabled
            && instance.authBridge.url) {
          try {
            const bridgeRes = await fetchImpl(instance.authBridge.url, {
              method: "POST",
              headers: { "content-type": "application/json",
                ...(instance.authBridge.hostHeader
                  ? { host: instance.authBridge.hostHeader } : {}) },
              body: JSON.stringify({ passcode }),
              signal: AbortSignal.timeout(5000),
            });
            ok = bridgeRes.ok;
            viaBridge = ok;
          } catch { ok = false; }
        }
        if (!ok) {
          const entry = fail || { count: 0, until: 0 };
          entry.count += 1;
          if (entry.count >= 10) { entry.until = Date.now() + 5 * 60 * 1000; entry.count = 0; }
          loginFails.set(username.toLowerCase(), entry);
          if (instance) { audit(instance, "session", "login.failed", {}); store.save(); }
          if ((req.headers.get("content-type") || "").includes("application/json")) {
            return json({ error: "wrong username or passcode" }, 401);
          }
          return html(loginPage("wrong username or passcode", originFor(url, req)), 401);
        }
        loginFails.delete(username.toLowerCase());
        let instanceKeyRaw = null;
        if (instance.encrypted && instance.wrappedKeys?.passphrase) {
          instanceKeyRaw = await unwrapInstanceKeyWithPasscode(instance.wrappedKeys.passphrase, passcode);
        }
        const sessionId = makeSession(instance, instanceKeyRaw);
        audit(instance, "session", viaBridge ? "login.bridge.success" : "login.success", {});
        store.save();
        const cookie = sessionCookie(url, sessionId, req);
        if ((req.headers.get("content-type") || "").includes("application/json")) {
          return json({ ok: true, instanceId: instance.id, username: instance.username }, 200, { "set-cookie": cookie });
        }
        return new Response(null, { status: 303, headers: { location: "/", "set-cookie": cookie } });
      }

      if (path === "/logout" && method === "POST") {
        const sessionId = cookieValue(req, SESSION_COOKIE);
        if (sessionId) sessions.delete(sessionId);
        return new Response(null, {
          status: 303,
          headers: { location: "/login", "set-cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` },
        });
      }

      // ----- passkeys -----
      // login options (unauthenticated): username optional. naming a tenant
      // binds the challenge to that tenant and lists its credentials;
      // omitting it is the discoverable-credential (resident key) flow.
      // unknown usernames get the same shape with no credentials listed.
      if (path === "/api/passkey/options" && method === "POST") {
        const body = await readBody(req);
        const username = String(body.username || "").trim();
        const instance = username ? store.getByUsername(username) : null;
        const challenge = issueChallenge({ purpose: "login", instanceId: instance?.id || null });
        return json({
          challenge,
          rp: { name: "dashboard", id: rpIdFor(url, req) },
          user: {
            id: b64urlEncode(new TextEncoder().encode(instance?.id || username || "tenant")),
            name: username,
            displayName: username,
          },
          pubKeyCredParams: PASSKEY_ALGS,
          timeout: 60000,
          attestation: "none",
          authenticatorSelection: {
            residentKey: "required",
            requireResidentKey: true,
            userVerification: "required",
          },
          userVerification: "required",
          allowCredentials: (instance?.passkeys || []).map((c) => ({
            type: "public-key",
            id: c.id,
            transports: c.transports?.length ? c.transports : PASSKEY_TRANSPORTS,
          })),
        });
      }

      // enrollment options: session-only, challenge bound to this session
      // and tenant. passcode login is the bootstrap that gets you here.
      if (path === "/api/passkey/enroll/options" && method === "POST") {
        const actor = await resolveActor(req);
        const denied = guard(actor, {});
        if (denied) return denied;
        const instance = actor.instance;
        const challenge = issueChallenge({
          purpose: "enroll", instanceId: instance.id, sessionId: actor.sessionId,
        });
        return json({
          challenge,
          rp: { name: "dashboard", id: rpIdFor(url, req) },
          user: {
            id: b64urlEncode(new TextEncoder().encode(instance.id)),
            name: instance.username,
            displayName: instance.username,
          },
          pubKeyCredParams: PASSKEY_ALGS,
          timeout: 60000,
          attestation: "none",
          authenticatorSelection: {
            residentKey: "required",
            requireResidentKey: true,
            userVerification: "required",
          },
          excludeCredentials: (instance.passkeys || []).map((c) => ({
            type: "public-key",
            id: c.id,
            transports: c.transports?.length ? c.transports : PASSKEY_TRANSPORTS,
          })),
        });
      }

      if (path === "/api/passkey/enroll" && method === "POST") {
        const actor = await resolveActor(req);
        const denied = guard(actor, {});
        if (denied) return denied;
        const instance = actor.instance;
        const body = await readBody(req);
        const credential = normalizeCredential(body);
        const entry = credential.clientDataJSON
          ? consumeChallenge(challengeOf(credential), "enroll")
          : null;
        const refuse = (message, status = 400) => {
          audit(instance, "session", "passkey.enroll.failed", { reason: message });
          store.save();
          return json({ error: message }, status);
        };
        if (!entry) return refuse("challenge missing, expired, or already used", 401);
        if (entry.instanceId !== instance.id || entry.sessionId !== actor.sessionId) {
          return refuse("challenge was not issued for this session", 403);
        }
        let record;
        try {
          record = await verifyRegistration(credential, {
            expectedChallenge: challengeOf(credential),
            expectedOrigin: originFor(url, req),
            rpId: rpIdFor(url, req),
          });
        } catch (err) {
          return refuse(String(err?.message || err), 401);
        }
        const existing = store.findCredentialById(record.id);
        if (existing) {
          return refuse(
            existing.instance.id === instance.id
              ? "this passkey is already enrolled"
              : "this passkey belongs to another tenant",
            409,
          );
        }
        record.label = String(body.label || body.credential?.label || "");
        instance.passkeys = instance.passkeys || [];
        instance.passkeys.push(record);
        audit(instance, "session", "passkey.enroll", {
          credentialId: record.id, alg: record.alg, transports: record.transports,
        });
        store.save();
        return json({
          ok: true,
          passkey: { id: record.id, alg: record.alg, transports: record.transports, createdAt: record.createdAt },
        }, 201);
      }

      if (path === "/api/passkey/verify" && method === "POST") {
        const body = await readBody(req);
        const credential = normalizeCredential(body);
        const entry = credential.clientDataJSON
          ? consumeChallenge(challengeOf(credential), "login")
          : null;
        const found = credential.credentialId ? store.findCredentialById(credential.credentialId) : null;
        const refuse = (message, status = 401) => {
          if (found) {
            audit(found.instance, "session", "login.passkey.failed", { reason: message });
            store.save();
          }
          return json({ error: message }, status);
        };
        if (!entry) return refuse("challenge missing, expired, or already used");
        if (!found) return refuse("unknown passkey credential");
        const { instance, credential: stored } = found;
        // cross-tenant: a credential only ever logs in its own tenant —
        // not the tenant named in the request, not the tenant the
        // challenge was issued for, if either differs.
        const named = String(body.username || "").trim();
        if (named && instance.username.toLowerCase() !== named.toLowerCase()) {
          return refuse("passkey belongs to another tenant", 403);
        }
        if (entry.instanceId && entry.instanceId !== instance.id) {
          return refuse("challenge was issued for another tenant", 403);
        }
        if (credential.userHandle) {
          const handle = new TextDecoder().decode(credential.userHandle);
          if (handle !== instance.id) return refuse("user handle does not match tenant", 403);
        }
        let verified;
        try {
          verified = await verifyAssertion(stored, credential, {
            expectedChallenge: challengeOf(credential),
            expectedOrigin: originFor(url, req),
            rpId: rpIdFor(url, req),
          });
        } catch (err) {
          return refuse(String(err?.message || err));
        }
        stored.signCount = Math.max(stored.signCount || 0, verified.signCount);
        stored.lastUsedAt = new Date().toISOString();
        // no prf yet: the session authenticates but holds no instance key,
        // so encrypted content stays ciphertext until passcode login.
        const sessionId = makeSession(instance, null);
        audit(instance, "session", "login.passkey.success", { credentialId: stored.id });
        store.save();
        return json({
          ok: true,
          instanceId: instance.id,
          username: instance.username,
          keyLocked: Boolean(instance.encrypted),
        }, 200, { "set-cookie": sessionCookie(url, sessionId, req) });
      }

      if (path === "/api/passkeys" && method === "GET") {
        const actor = await resolveActor(req);
        const denied = guard(actor, {});
        if (denied) return denied;
        return json({
          passkeys: (actor.instance.passkeys || []).map(
            ({ id, alg, transports, label, createdAt, lastUsedAt }) =>
              ({ id, alg, transports, label, createdAt, lastUsedAt }),
          ),
        });
      }
      const passkeyMatch = path.match(/^\/api\/passkeys\/([^/]+)$/);
      if (passkeyMatch && method === "DELETE") {
        const actor = await resolveActor(req);
        const denied = guard(actor, {});
        if (denied) return denied;
        const id = decodeURIComponent(passkeyMatch[1]);
        const before = (actor.instance.passkeys || []).length;
        actor.instance.passkeys = (actor.instance.passkeys || []).filter((c) => c.id !== id);
        if (actor.instance.passkeys.length === before) return json({ error: "no such passkey" }, 404);
        record(actor, "passkey.revoke", { credentialId: id });
        return json({ ok: true });
      }

      if (path.startsWith("/view/") && method === "GET") {
        const instanceId = decodeURIComponent(path.slice("/view/".length));
        const instance = store.getInstance(instanceId) || store.getByUsername(instanceId);
        if (!instance || !instance.publicView) {
          return html(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>not public</title>
<style>${css}</style></head><body><main><h1>not public</h1>
<p>this dashboard does not have a public view turned on.</p></main></body></html>`, 404);
        }
        return html(await publicPage(instance, originFor(url, req)));
      }

      if (path === "/" && method === "GET") {
        const actor = await resolveActor(req);
        if (!actor || actor.kind !== "session") return html(loginPage("", originFor(url, req)));
        return html(await dashboardPage(actor, originFor(url, req)));
      }

      if (path === "/builder" && method === "GET") {
        const actor = await resolveActor(req);
        if (!actor || actor.kind !== "session") return html(loginPage("", originFor(url, req)), 401);
        return html(await builderPage(actor, originFor(url, req)));
      }

      // everything below needs an actor
      const actor = await resolveActor(req);
      const namedInstanceId = url.searchParams.get("instanceId") || url.searchParams.get("instance");

      if (path === "/mcp" && method === "POST") {
        const denied = guard(actor, { classes: ["task", "wiring"], namedInstanceId });
        if (denied) return denied;
        const body = await readBody(req);
        // every tools/call appends one mcp.call audit entry: token id/class,
        // tool, args summary (ids/paths, never content/secrets), dry-run
        // marked, revision before/after, result code. success, refusal,
        // and dry-run alike.
        const revisionBefore = actor.instance.grammarDoc
          ? revisionOf(actor) : { revision: 0, hash: null };
        const auditCall = ({ tool, args, dryRun, resultCode, result }) => {
          const after = actor.instance.grammarDoc
            ? revisionOf(actor) : { revision: 0, hash: null };
          audit(actor.instance, actorName(actor), "mcp.call", {
            tool,
            tokenId: actor.kind === "token" ? actor.token.id : null,
            tokenClass: actor.kind === "session" ? "session" : actor.tokenClass,
            argsSummary: summarizeArgs(tool, args || {}),
            dryRun: Boolean(dryRun),
            resultCode,
            revisionBefore: revisionBefore.revision,
            revisionAfter: after.revision,
            hashBefore: revisionBefore.hash,
            hashAfter: after.hash,
            ...(dryRun && result ? {
              resultingRevision: result.resultingRevision ?? result.revision,
              resultingHash: result.resultingHash ?? result.hash,
            } : {}),
          });
          store.save();
        };
        if (body?.params?.arguments?.instanceId && body.params.arguments.instanceId !== actor.instance.id) {
          const structured = structuredError(teachingError("cross-tenant-refused",
            "cross-tenant access refused: this token is scoped to one instance"));
          if (body.method === "tools/call") {
            auditCall({ tool: body.params?.name, args: body.params?.arguments || {},
              dryRun: Boolean(body.params?.arguments?.dryRun), resultCode: structured.code });
          }
          return json({ jsonrpc: "2.0", id: body.id ?? null,
            error: { code: -32001, message: structured.message, data: structured } }, 403);
        }
        const response = await handleMcp(body, {
          tokenClass: actor.kind === "session" ? "session" : actor.tokenClass,
          ops: mcpOps(actor),
          auditCall,
        });
        // token class filtering is the boundary for token callers; a logged-in
        // session (the tenant themselves) may call either class of tool.
        if (response === null) return new Response(null, { status: 204 });
        return json(response);
      }

      if (path === "/api/me" && method === "GET") {
        const denied = guard(actor, { classes: ["task", "wiring"], namedInstanceId });
        if (denied) return denied;
        return json({
          instanceId: actor.instance.id,
          username: actor.instance.username,
          encrypted: actor.instance.encrypted,
          publicView: actor.instance.publicView,
          actor: actorName(actor),
        });
      }

      if (path === "/api/dashboard" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json({ doc: actor.instance.grammarDoc, tasks: await listTasks(actor) });
      }

      if (path === "/api/catalogue" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json({ components: catalogueOf(core, actor.instance).components, overlay: actor.instance.overlay || [], corePresent: core.present });
      }
      if (path === "/api/templates" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).list_templates());
      }
      if (path === "/api/units" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).list_units());
      }
      if (path === "/api/units" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).add_unit(body), 201);
      }
      if (path === "/api/units/reorder" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).reorder_unit(body));
      }
      const unitMatch = path.match(/^\/api\/units\/([^/]+)(\/binding|\/settings)?$/);
      if (unitMatch) {
        const unitId = decodeURIComponent(unitMatch[1]);
        const sub = unitMatch[2];
        if (method === "DELETE" && !sub) {
          const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
          if (denied) return denied;
          return json(await wiringOps(actor).remove_unit({ unitId }));
        }
        if (method === "PUT" && sub === "/binding") {
          const body = await readBody(req);
          const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
          if (denied) return denied;
          return json(await wiringOps(actor).set_binding({ unitId, binding: body.binding ?? body }));
        }
        if (method === "PUT" && sub === "/settings") {
          const body = await readBody(req);
          const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
          if (denied) return denied;
          return json(await wiringOps(actor).set_settings({ unitId, settings: body.settings ?? body }));
        }
      }
      if (path === "/api/overlay" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).list_overlay());
      }
      if (path === "/api/overlay" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).add_overlay_component(body), 201);
      }
      const overlayMatch = path.match(/^\/api\/overlay\/(.+)$/);
      if (overlayMatch && method === "DELETE") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).remove_overlay_component({ componentId: decodeURIComponent(overlayMatch[1]) }));
      }
      if (path === "/api/templates/apply" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).apply_template(body));
      }
      if (path === "/api/templates/save" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).save_template(body), 201);
      }
      if (path === "/api/export" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).export_dashboard());
      }
      if (path === "/api/import" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await wiringOps(actor).import_dashboard(body));
      }
      if (path === "/api/doc" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json({ doc: actor.instance.grammarDoc });
      }
      if (path === "/api/doc" && method === "PUT") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        const doc = setDoc(actor, body.doc ?? body, "dashboard.put");
        return json({ doc, ...revisionOf(actor) });
      }

      if (path === "/api/theme" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json(themePayload(actor));
      }
      if (path === "/api/theme" && method === "PUT") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await setTheme(actor, body));
      }
      if (path === "/api/theme/preview" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json(await previewTheme(actor, body));
      }

      if (path === "/api/tasks" && method === "GET") {
        const denied = guard(actor, { classes: ["task"], namedInstanceId });
        if (denied) return denied;
        const filter = Object.fromEntries(url.searchParams);
        return json({ tasks: await listTasks(actor, filter) });
      }
      if (path === "/api/tasks" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["task"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json({ task: await createTask(actor, body) }, 201);
      }
      const taskMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
      if (taskMatch && method === "PATCH") {
        const body = await readBody(req);
        const denied = guard(actor, { classes: ["task"], namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        return json({ task: await updateTask(actor, decodeURIComponent(taskMatch[1]), body) });
      }
      if (taskMatch && method === "DELETE") {
        const denied = guard(actor, { classes: ["task"], namedInstanceId });
        if (denied) return denied;
        const id = decodeURIComponent(taskMatch[1]);
        actor.instance.tasks = actor.instance.tasks.filter((t) => t.id !== id);
        record(actor, "task.delete", { taskId: id });
        return json({ ok: true });
      }

      if (path === "/api/tokens" && method === "GET") {
        const denied = guard(actor, { namedInstanceId }); // session only
        if (denied) return denied;
        return json({
          tokens: actor.instance.tokens.map((t) => ({
            id: t.id,
            class: t.class,
            label: t.label,
            createdAt: t.createdAt,
            expiresAt: t.expiresAt || null,
            expired: isTokenExpired(t),
            revokedAt: t.revokedAt,
          })),
        });
      }
      if (path === "/api/tokens" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        if (!["task", "wiring"].includes(body.class)) {
          return json({ error: "class must be task or wiring" }, 400);
        }
        let expiresAt;
        try {
          expiresAt = resolveTokenExpiry(body);
        } catch (err) {
          return json({ error: String(err?.message || err) }, 400);
        }
        const value = randomToken();
        const token = {
          id: randomId("tok_"),
          class: body.class,
          label: String(body.label || ""),
          hash: await sha256Hex(value),
          createdAt: new Date().toISOString(),
          expiresAt,
          revokedAt: null,
        };
        actor.instance.tokens.push(token);
        record(actor, "token.mint", { tokenId: token.id, class: token.class, label: token.label, expiresAt });
        // shown once: this response is the only place the value ever appears.
        return json({ token: value, id: token.id, class: token.class, label: token.label, expiresAt }, 201);
      }
      const rotateMatch = path.match(/^\/api\/tokens\/([^/]+)\/rotate$/);
      if (rotateMatch && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        const old = actor.instance.tokens.find((t) => t.id === decodeURIComponent(rotateMatch[1]));
        if (!old) return json({ error: "no such token" }, 404);
        if (old.revokedAt) return json({ error: "token already revoked" }, 409);
        let expiresAt;
        try {
          // explicit expiry wins; otherwise keep the old expiry if it is
          // still ahead, else fall back to the default lifetime.
          const wantsExpiry = body.expiresAt || body.ttlDays || body.ttlSeconds;
          expiresAt = wantsExpiry
            ? resolveTokenExpiry(body)
            : (old.expiresAt && !isTokenExpired(old) ? old.expiresAt : resolveTokenExpiry({}));
        } catch (err) {
          return json({ error: String(err?.message || err) }, 400);
        }
        const value = randomToken();
        const token = {
          id: randomId("tok_"),
          class: old.class,
          label: String(body.label ?? old.label ?? ""),
          hash: await sha256Hex(value),
          createdAt: new Date().toISOString(),
          expiresAt,
          revokedAt: null,
        };
        old.revokedAt = new Date().toISOString();
        actor.instance.tokens.push(token);
        record(actor, "token.rotate", {
          tokenId: token.id, rotatedFrom: old.id, class: token.class, label: token.label, expiresAt,
        });
        return json({ token: value, id: token.id, class: token.class, label: token.label, expiresAt, rotatedFrom: old.id }, 201);
      }
      const tokenMatch = path.match(/^\/api\/tokens\/([^/]+)$/);
      if (tokenMatch && method === "DELETE") {
        const denied = guard(actor, { namedInstanceId });
        if (denied) return denied;
        const token = actor.instance.tokens.find((t) => t.id === decodeURIComponent(tokenMatch[1]));
        if (!token) return json({ error: "no such token" }, 404);
        token.revokedAt = new Date().toISOString();
        record(actor, "token.revoke", { tokenId: token.id, class: token.class });
        return json({ ok: true });
      }

      if (path === "/api/audit" && method === "GET") {
        const denied = guard(actor, { namedInstanceId }); // session only, tenant-readable
        if (denied) return denied;
        return json({ audit: actor.instance.audit });
      }

      if (path === "/api/public-view" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        actor.instance.publicView = Boolean(body.enabled);
        record(actor, "public_view.set", { enabled: actor.instance.publicView });
        return json({ publicView: actor.instance.publicView, viewPath: `/view/${actor.instance.id}` });
      }

      if (path === "/api/providers" && method === "GET") {
        const denied = guard(actor, { classes: ["wiring"], namedInstanceId });
        if (denied) return denied;
        return json({ providers: listProviders(actor.instance, env) });
      }
      const providerSetupMatch = path.match(/^\/api\/providers\/([^/]+)\/setup$/);
      if (providerSetupMatch && method === "POST") {
        // session-only credential-ref ingestion. refs only: a raw secret,
        // username, or password in the body is refused, never stored.
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        const providerId = decodeURIComponent(providerSetupMatch[1]);
        const provider = PROVIDERS[providerId];
        if (!provider) return json({ error: `unknown provider "${providerId}"` }, 404);
        for (const k of Object.keys(body)) {
          if (/password|passcode|secret|token|username/i.test(k)) {
            return json({ error: `refusing "${k}": provider setup takes credential refs only, never raw secrets` }, 400);
          }
        }
        const ref = body.credentialRef || {};
        const kinds = ["server-env", "oauth", "vault", "passkey-ceremony"];
        if (!kinds.includes(ref.kind) || typeof ref.ref !== "string" || !ref.ref) {
          return json({ error: `credentialRef {kind: ${kinds.join("|")}, ref} is required` }, 400);
        }
        if (ref.kind === "server-env" && !/^[A-Z][A-Z0-9_]*$/.test(ref.ref)) {
          return json({ error: "server-env ref must be an env var name (A-Z, 0-9, _)" }, 400);
        }
        if (ref.kind !== "server-env" && !/^[A-Za-z0-9_.\-:/]+$/.test(ref.ref)) {
          return json({ error: "credential ref must be a non-secret identifier" }, 400);
        }
        const config = {};
        for (const [k, v] of Object.entries(body.config || {})) {
          if (!["feedUrl", "hostHeader"].includes(k) || typeof v !== "string") {
            return json({ error: `config "${k}" is not a declared non-secret param` }, 400);
          }
          if (k === "feedUrl") {
            let parsed;
            try { parsed = new URL(v); } catch { return json({ error: "feedUrl must be a url" }, 400); }
            if (parsed.username || parsed.password) {
              return json({ error: "feedUrl must not carry credentials" }, 400);
            }
          }
          config[k] = v;
        }
        const prior = actor.instance.providers?.[providerId] || {};
        // oauth/vault/passkey ceremonies are honest stubs in this slice:
        // the ref is recorded, state stays needs-credentials until the
        // ceremony lands. server-env is ready when the env ref is present.
        const state = ref.kind === "server-env"
          ? (env[ref.ref] ? "ready" : "needs-credentials")
          : "needs-credentials";
        actor.instance.providers = actor.instance.providers || {};
        actor.instance.providers[providerId] = {
          state,
          credentialRef: { kind: ref.kind, ref: ref.ref },
          config: { ...(prior.config || {}), ...config },
          consentScope: body.consentScope || provider.scope,
          health: { ok: state === "ready",
            reason: state === "ready" ? "server-env ref present"
              : ref.kind === "server-env" ? `env ref ${ref.ref} not present on host`
              : `${ref.kind} ceremony not implemented yet; ref recorded` },
          cacheWatermark: prior.cacheWatermark || null,
        };
        record(actor, "provider.setup", { provider: providerId, kind: ref.kind, state });
        return json({ provider: providerId, state,
          instance: providerState(actor.instance, providerId, env) });
      }

      if (path === "/api/change-passcode" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        const passcode = String(body.passcode || "");
        if (passcode.length < 8) return json({ error: "passcode must be at least 8 characters" }, 400);
        if (actor.instance.encrypted) {
          const key = actor.session.instanceKeyRaw;
          if (!key) return json({ error: "log in with your passcode first so the instance key can be re-wrapped" }, 409);
          actor.instance.wrappedKeys.passphrase =
            await wrapInstanceKeyForPasscode(key, passcode);
        }
        actor.instance.passcodeVerifier = await makePasscodeVerifier(passcode);
        record(actor, "passcode.change", {});
        return json({ ok: true });
      }

      if (path === "/api/auth-bridge" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        if (!actor.instance.authBridge) {
          return json({ error: "no auth bridge configured on this instance" }, 400);
        }
        actor.instance.authBridge.enabled = Boolean(body.enabled);
        record(actor, "auth_bridge.set", { enabled: actor.instance.authBridge.enabled });
        return json({ ok: true, enabled: actor.instance.authBridge.enabled });
      }

      // dispatch parity: session-gated proxy to the tasks api with the
      // bridge/read credential refs from this host's env file. audit
      // carries task id + instruction length, never the instruction.
      if (path === "/api/dispatch" && method === "POST") {
        const body = await readBody(req);
        const denied = guard(actor, { namedInstanceId: body.instanceId || namedInstanceId });
        if (denied) return denied;
        const bridge = env.TASKS_BRIDGE_TOKEN || "";
        if (!bridge) return json({ error: "dispatch not configured" }, 503);
        const taskId = body.task_id;
        if (typeof taskId !== "string" || !/^[a-z0-9][a-z0-9\-_]*$/.test(taskId)) {
          return json({ error: "invalid task_id" }, 400);
        }
        const instruction = body.instruction;
        if (typeof instruction !== "string" || !instruction || instruction.length > 2000) {
          return json({ error: "instruction required, max 2000 chars" }, 400);
        }
        let upstream;
        try {
          upstream = await fetchImpl(`https://api.casuconsulto.click/tasks/${taskId}/dispatch`, {
            method: "POST",
            headers: { authorization: `Bearer ${bridge}`, "content-type": "application/json" },
            body: JSON.stringify({ instruction }),
            signal: AbortSignal.timeout(10000),
          });
        } catch {
          record(actor, "dispatch.failed", { taskId, reason: "tasks api unreachable" });
          return json({ error: "tasks api unreachable" }, 502);
        }
        const text = await upstream.text();
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { /* raw */ }
        record(actor, upstream.ok ? "dispatch.request" : "dispatch.failed",
          { taskId, instructionLength: instruction.length, status: upstream.status });
        if (parsed !== null) return json(parsed, upstream.status);
        return new Response(text, { status: upstream.status,
          headers: { "content-type": "text/plain" } });
      }
      if (path === "/api/dispatch-status" && method === "GET") {
        const denied = guard(actor, { namedInstanceId });
        if (denied) return denied;
        const readToken = env.TASKS_READ_TOKEN || "";
        if (!readToken) return json({ error: "dispatch status not configured" }, 503);
        const taskId = url.searchParams.get("task_id");
        if (typeof taskId !== "string" || !/^[a-z0-9][a-z0-9\-_]*$/.test(taskId)) {
          return json({ error: "invalid task_id" }, 400);
        }
        let upstream;
        try {
          upstream = await fetchImpl(`https://api.casuconsulto.click/tasks/${taskId}`, {
            headers: { authorization: `Bearer ${readToken}` },
            signal: AbortSignal.timeout(10000),
          });
        } catch {
          return json({ error: "tasks api unreachable" }, 502);
        }
        let task = null;
        try { task = await upstream.json(); } catch { /* fall through */ }
        if (!upstream.ok) return json({ error: (task && task.error) || "tasks api error" }, upstream.status);
        return json({ ok: true, dispatch: {
          state: task.dispatch_state ?? null,
          job_id: task.dispatch_job_id ?? null,
          report: task.dispatch_report ?? "",
          updated_at: task.dispatch_updated_at ?? null,
        } });
      }

      if (path === "/api/diagnostics" && method === "GET") {
        const denied = guard(actor, { classes: ["task", "wiring"], namedInstanceId });
        if (denied) return denied;
        return json(diagnostics(actor));
      }

      return json({ error: "not found" }, 404);
    } catch (err) {
      const message = String(err?.message || err);
      const status = message.startsWith("no such") ? 404 : 400;
      // rest keeps the plain error string the builder reads, and carries
      // the same structured teaching error mcp returns.
      return json({ error: message, errorDetail: structuredError(err) }, status);
    }
  }

  return { fetch: fetchHandler, store, core, sessions };
}

// ---------- cli ----------

if (import.meta.main) {
  const args = process.argv.slice(2);
  const storePath = process.env.STORE_PATH || "./data/store.json";
  const store = new Store({ path: storePath });

  if (args[0] === "provision") {
    // manual provisioning only: bun src/server.js provision <username> [--unencrypted] [--public] [--agent-key]
    // passcode comes from PASSCODE env so it stays out of shell history where possible.
    const username = args[1];
    const passcode = process.env.PASSCODE;
    if (!username || !passcode) {
      console.error("usage: PASSCODE=... bun src/server.js provision <username> [--unencrypted] [--public] [--agent-key]");
      process.exit(1);
    }
    const { instance, agentPrivateKeyJwk } = await provisionInstance(store, {
      username,
      passcode,
      encrypted: !args.includes("--unencrypted"),
      publicView: args.includes("--public"),
      generateAgentKey: args.includes("--agent-key"),
    });
    console.log(`provisioned ${instance.username} (${instance.id}) encrypted=${instance.encrypted} publicView=${instance.publicView}`);
    if (agentPrivateKeyJwk) {
      console.log("agent private key jwk — shown once, store it outside this host:");
      console.log(JSON.stringify(agentPrivateKeyJwk));
    }
  } else if (args[0] === "provision-oz-prod") {
    // canonical tenant: oz unencrypted, public view on, parity doc +
    // overlay, provider state + auth bridge installed (src/prod.js).
    // bootstrap passcode from env, never printed; oz's existing passcode
    // works via the bridge. demo tenant is never seeded here.
    const passcode = process.env.BOOTSTRAP_PASSCODE;
    if (!passcode) { console.error("usage: BOOTSTRAP_PASSCODE=... bun src/server.js provision-oz-prod"); process.exit(1); }
    if (store.getByUsername("oz")) { console.log("oz already provisioned; leaving store untouched"); process.exit(0); }
    const { provisionOzProd } = await import("./prod.js");
    const instance = await provisionOzProd(store, { passcode });
    console.log(`provisioned oz (${instance.id}) unencrypted publicView=true units=${instance.grammarDoc.panes[0].units.length}`);
  } else if (args[0] === "provision-oz-preview") {
    // preview-host oz tenant for parity signoff vs live data: same
    // doc/providers/auth bridge, public view OFF (login-only).
    const passcode = process.env.BOOTSTRAP_PASSCODE;
    if (!passcode) { console.error("usage: BOOTSTRAP_PASSCODE=... bun src/server.js provision-oz-preview"); process.exit(1); }
    if (store.getByUsername("oz")) { console.log("oz already provisioned; leaving store untouched"); process.exit(0); }
    const { provisionOzPreview } = await import("./prod.js");
    const instance = await provisionOzPreview(store, { passcode });
    console.log(`provisioned oz (${instance.id}) unencrypted publicView=false units=${instance.grammarDoc.panes[0].units.length}`);
  } else if (args[0] === "apply-oz-prod-style") {
    // visual parity for the already-provisioned canonical oz tenant:
    // shell.theme hub + page title, idempotent, audited. run with the
    // unit stopped (or accept the store backup rotation) so the
    // running server does not overwrite the change on its next save.
    const { applyOzProdStyle } = await import("./prod.js");
    const result = applyOzProdStyle(store);
    console.log(`oz prod style: changed=${result.changed} theme=${result.after.theme} title=${result.after.title}`);
  } else if (args[0] === "set-theme") {
    // bun src/server.js set-theme <username> <default|hub>
    // operator rollback/apply for a built-in theme; custom
    // definitions go through the builder editor or PUT /api/theme.
    const username = args[1];
    const themeName = args[2];
    if (!username || !themeName) {
      console.error("usage: bun src/server.js set-theme <username> <default|hub>");
      process.exit(1);
    }
    const instance = store.getByUsername(username);
    if (!instance) { console.error(`no such tenant: ${username}`); process.exit(1); }
    const { definition } = resolveTheme(themeName);
    const doc = structuredClone(instance.grammarDoc);
    doc.shell = { ...(doc.shell || {}), theme: themeName };
    instance.grammarDoc = doc;
    instance.audit = instance.audit || [];
    instance.audit.push({
      id: `aud_theme_${Date.now().toString(36)}`,
      ts: new Date().toISOString(), actor: "system",
      action: "theme.set.cli", detail: { name: definition.name, structure: definition.structure },
    });
    store.save();
    console.log(`theme for ${username}: ${definition.name} (${definition.structure} structure)`);
  } else if (args[0] === "demo-trial") {
    // trial readiness for the host demo tenant only: blank doc, synthetic
    // only, public view off, expiring trial wiring+task tokens minted and
    // printed once for out-of-band relay. run with the unit stopped.
    //   bun src/server.js demo-trial [--ttl-days 3] [--reset-only]
    const { resetDemoTrial, mintDemoTrialTokens } = await import("./demo-trial.js");
    const reset = resetDemoTrial(store);
    console.log("demo trial reset:", JSON.stringify(reset, null, 2));
    if (!args.includes("--reset-only")) {
      const ttlIndex = args.indexOf("--ttl-days");
      const ttlDays = ttlIndex >= 0 ? Number(args[ttlIndex + 1]) : 3;
      const minted = await mintDemoTrialTokens(store, { ttlDays });
      console.log("trial tokens — shown once, relay out of band, revoke after the trial:");
      for (const cls of ["wiring", "task"]) {
        console.log(`${cls}: ${minted[cls].token} (id ${minted[cls].tokenId}, expires ${minted[cls].expiresAt})`);
      }
    }
  } else if (args[0] === "seed-demo") {
    // public demo provisioning: synthetic demo tenant only, passcode from
    // DEMO_PASSCODE env (never printed, verifier-only at rest). no oz
    // tenant on a public surface.
    const passcode = process.env.DEMO_PASSCODE;
    if (!passcode) { console.error("usage: DEMO_PASSCODE=... bun src/server.js seed-demo"); process.exit(1); }
    const { seedDemo } = await import("../demo/seed.js");
    const seeded = await seedDemo(store, { demoPasscode: passcode, includeOz: false });
    console.log("demo tenant seeded:", JSON.stringify(
      Object.fromEntries(Object.entries(seeded).map(([k, v]) =>
        [k, { username: v.username, instanceId: v.instanceId, taskCount: v.taskCount }])), null, 2));
  } else {
    if (process.env.DEMO_SEED === "1" && store.listInstances().length === 0) {
      const { seedDemo } = await import("../demo/seed.js");
      const seeded = await seedDemo(store);
      console.log("demo seeded:", JSON.stringify(seeded, null, 2));
    }
    const app = await createApp({ store, rpId: process.env.PASSKEY_RP_ID || null, origin: process.env.PASSKEY_ORIGIN || null });
    const port = Number(process.env.PORT || 8787);
    const hostname = process.env.HOST || "127.0.0.1";
    Bun.serve({ port, hostname, fetch: app.fetch });
    console.log(`dashboard grammar listening on http://${hostname}:${port} (store: ${storePath}, grammar core present: ${app.core.present})`);
  }
}
