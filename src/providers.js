// dashboard grammar: provider / content-type registry (minimal, prod slice).
// javascript/bun only, no dependencies.
//
// design (oz): a unit binds to a content type; a provider produces content
// types; a tenant holds per-provider instance state. credentials are only
// ever referenced ({kind, ref}) — never usernames, passwords, or raw secrets
// in the grammar doc, this registry, or instance state. server-env providers
// are ready when the named env ref is present on the host; oauth / vault /
// passkey-ceremony ingestion is stubbed honestly in the setup route.
//
// scopes: public (anyone), authed (logged-in tenant session), tenant-private
// (the tenant's own store). public rendering resolves ONLY public-scope
// providers — authed providers are not fetched at all for a public view, so
// authed content cannot leak by scrubbing failure; scrubbing is the second
// layer, not the first.
//
// failure modes per provider: stale-marked (last-good data + visible stale
// words), empty-words (declared empty state), fail-loud (error words in the
// unit, never a silent empty). no silent render fallback anywhere here.

export const CONTENT_TYPES = {
  "counter:streak": { version: 1, shape: "record", scope: "public",
    fields: ["value", "label", "secondary", "detail"],
    source: "tenant streak module; producer computes day counts from start dates" },
  "checkins:axes": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["date", "time", "values", "detail"],
    source: "tenant check-in entries feed; null is a gap, never zero" },
  "groups:needs-you": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["id", "title", "detail", "status", "priority", "date", "group"],
    source: "tracked items with status needs_you, grouped by area, priority order" },
  "groups:still-on-board": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["id", "title", "detail", "status", "priority", "date", "group"],
    source: "tracked items with any other status, grouped by area, priority order" },
  "basics:today": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["label"], source: "tenant at-a-glance fact list" },
  "modules:for-you": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "detail", "source"],
    source: "tenant rail modules excluding the streak module" },
  "agenda:coming-up": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "when", "detail"],
    source: "tenant agenda: today entries then upcoming entries" },
  "shared:with-you": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "detail", "source"], source: "spaces shared with the tenant" },
  "travel:today": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "when", "place", "legs", "fallback"],
    source: "tenant travel plan for the day; unverified legs declared, never guessed" },
  "projects:in-motion": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["id", "title", "detail", "status", "priority", "tag", "date", "stall"],
    source: "tenant project list, stalled/blocked first" },
  "repos:all": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "detail", "source", "time", "meta", "url"],
    source: "tenant repo list with latest commit per repo" },
  "digest:edition": { version: 1, shape: "record", scope: "public",
    fields: ["date", "overview", "stories", "projects"],
    source: "daily digest edition header" },
  "digest:stories": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["rank", "title", "detail", "source", "meta", "url"],
    source: "daily digest edition stories" },
  "digest:projects": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "detail", "url"], source: "daily digest edition projects" },
  "digest:archive": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["label"], source: "daily digest archive counts per edition" },
  "affect:readout": { version: 1, shape: "record", scope: "authed",
    fields: ["available", "mode", "stale", "generatedAt", "crossings"],
    source: "tacitus affect readout (shadow); authed-only, never fetched for public view" },
  "crossword:today": { version: 1, shape: "record", scope: "public",
    fields: ["grid", "across", "down"],
    source: "deterministic daily word-square rotation" },
  "blog:dailies": { version: 1, shape: "list-of-records", scope: "public",
    fields: ["title", "detail", "source", "time", "url"],
    source: "tacitus daily blog entries, public blog api kind=daily" },
};

const PARITY_BINDINGS = Object.keys(CONTENT_TYPES).filter((b) => b !== "blog:dailies");
const PUBLIC_BINDINGS = PARITY_BINDINGS.filter((b) => CONTENT_TYPES[b].scope === "public");

export const PROVIDERS = {
  "local-tasks": {
    id: "local-tasks",
    produces: ["tasks:*", "counts:*", "series:*", "catalog:*", "record:*", "notes:*"],
    paramsSchema: { group: { type: "string", label: "task group" } },
    authClass: "none",
    scope: "tenant-private",
    ttlMs: 0,
    failure: "empty-words",
    provenance: "this instance's own task store, same code path encrypted or not",
  },
  "dashboard-feed-public": {
    id: "dashboard-feed-public",
    produces: PUBLIC_BINDINGS,
    paramsSchema: {
      feedUrl: { type: "string", label: "producer feed url (non-secret)" },
      hostHeader: { type: "string", label: "host header for loopback feed" },
    },
    authClass: "server-env-bearer",
    scope: "public",
    ttlMs: 60 * 1000,
    failure: "stale-marked",
    provenance: "existing dashboard api producer-feed, scope=public (allowlist subset, affect never fetched upstream)",
  },
  "dashboard-feed-authed": {
    id: "dashboard-feed-authed",
    produces: PARITY_BINDINGS,
    paramsSchema: {
      feedUrl: { type: "string", label: "producer feed url (non-secret)" },
      hostHeader: { type: "string", label: "host header for loopback feed" },
    },
    authClass: "server-env-bearer",
    scope: "authed",
    ttlMs: 60 * 1000,
    failure: "stale-marked",
    provenance: "existing dashboard api producer-feed, scope=authed (full shaping incl. affect/request/dispatch/travel notes)",
  },
  "blog-api": {
    id: "blog-api",
    produces: ["blog:dailies"],
    paramsSchema: { feedUrl: { type: "string", label: "blog posts json url (non-secret)" } },
    authClass: "none",
    scope: "public",
    ttlMs: 5 * 60 * 1000,
    failure: "stale-marked",
    provenance: "public blog api posts.json, kind=daily entries only, no credentials",
  },
};

export const PROVIDER_STATES = ["unconfigured", "needs-credentials", "ready", "degraded", "revoked"];

const LOCAL_PREFIXES = ["tasks:", "counts:", "series:", "catalog:", "record:", "notes:"];

export function isLocalBinding(binding) {
  return LOCAL_PREFIXES.some((p) => String(binding || "").startsWith(p));
}

/** which provider serves a binding for an audience ("public" | "authed").
 * public audience can only ever name the public provider — authed content
 * types have no public provider and resolve to null (not fetched, not shown). */
export function providerForBinding(binding, audience = "authed") {
  if (isLocalBinding(binding)) return PROVIDERS["local-tasks"];
  if (!CONTENT_TYPES[binding]) return null;
  if (binding === "blog:dailies") return PROVIDERS["blog-api"];
  if (audience === "public") {
    return CONTENT_TYPES[binding].scope === "public"
      ? PROVIDERS["dashboard-feed-public"] : null;
  }
  return PROVIDERS["dashboard-feed-authed"];
}

/** per-tenant provider instance state, defaults filled. state lives on the
 * instance in the store: {state, credentialRef:{kind,ref}|null, config
 * (non-secret), consentScope, health, cacheWatermark}. */
export function providerState(instance, providerId, env = process.env) {
  const provider = PROVIDERS[providerId];
  if (!provider) throw new Error(`unknown provider "${providerId}"`);
  const stored = instance?.providers?.[providerId] || null;
  if (provider.authClass === "none") {
    return { provider: providerId, state: "ready", credentialRef: null,
      config: {}, consentScope: provider.scope,
      health: stored?.health || { ok: true }, cacheWatermark: stored?.cacheWatermark || null };
  }
  if (!stored) {
    return { provider: providerId, state: "unconfigured", credentialRef: null,
      config: {}, consentScope: null, health: { ok: false, reason: "not configured" },
      cacheWatermark: null };
  }
  let state = stored.state || "unconfigured";
  // server-env providers: ready exactly when the env ref is present.
  if (stored.credentialRef?.kind === "server-env" && state !== "revoked") {
    const present = Boolean(env[stored.credentialRef.ref]);
    if (!present && (state === "ready" || state === "degraded")) state = "needs-credentials";
    if (present && state === "needs-credentials") state = "ready";
  }
  return { provider: providerId, state,
    credentialRef: stored.credentialRef || null,
    config: stored.config || {},
    consentScope: stored.consentScope || null,
    health: stored.health || { ok: state === "ready" },
    cacheWatermark: stored.cacheWatermark || null };
}

export function listProviders(instance, env = process.env) {
  return Object.values(PROVIDERS).map((p) => ({
    id: p.id, produces: p.produces, paramsSchema: p.paramsSchema,
    authClass: p.authClass, scope: p.scope, ttlMs: p.ttlMs,
    failure: p.failure, provenance: p.provenance,
    instance: providerState(instance, p.id, env),
  }));
}

/** binding validation for add_unit / set_binding / import: every binding in
 * the doc must name a provider that is ready (degraded is allowed and
 * renders stale-marked). anything else fails loud naming provider + state. */
export function validateBindings(instance, doc, env = process.env) {
  const units = (doc?.panes || []).flatMap((p) => p.units || []);
  for (const unit of units) {
    const binding = unit.binding;
    if (!binding) continue;
    if (isLocalBinding(binding)) continue;
    if (!CONTENT_TYPES[binding]) {
      throw new Error(`unit "${unit.id}": unknown binding "${binding}" — no provider produces it ` +
        `(known content types: ${Object.keys(CONTENT_TYPES).join(", ")}; local: ${LOCAL_PREFIXES.join(" ")})`);
    }
    if (binding === "blog:dailies") continue; // public blog api, auth none, always ready
    const provider = PROVIDERS["dashboard-feed-authed"];
    const st = providerState(instance, provider.id, env);
    if (st.state !== "ready" && st.state !== "degraded") {
      throw new Error(`unit "${unit.id}": binding "${binding}" needs provider "${provider.id}" ` +
        `but its state is "${st.state}" — setup: the tenant configures provider "${provider.id}" in the builder (providers) ` +
        `with a credential ref (never a raw secret over mcp); call describe_provider {providerId:"${provider.id}"} for this instance's state, or bind a local source like tasks:needs-you meanwhile`);
    }
    if (CONTENT_TYPES[binding].scope === "public") {
      const pub = providerState(instance, "dashboard-feed-public", env);
      if (pub.state !== "ready" && pub.state !== "degraded") {
        throw new Error(`unit "${unit.id}": binding "${binding}" needs provider "dashboard-feed-public" ` +
          `for the public view but its state is "${pub.state}" — setup: the tenant configures provider "dashboard-feed-public" in the builder (providers) ` +
          `with a credential ref; call describe_provider {providerId:"dashboard-feed-public"} for this instance's state`);
      }
    }
  }
}

// ---------- public scrub (second layer; scope-filtering is the first) ----

const FORBIDDEN_EXACT = new Set(["request", "token", "passcode", "secret", "hash"]);
export function scrubPublic(value) {
  if (Array.isArray(value)) return value.map(scrubPublic);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const lk = k.toLowerCase();
      if (k.startsWith("_") || k.startsWith("dispatch_") || FORBIDDEN_EXACT.has(lk)) continue;
      if (lk.includes("token") || lk.includes("passcode") || lk.includes("secret")) continue;
      out[k] = scrubPublic(v);
    }
    return out;
  }
  return value;
}

// ---------- payload mapping: dashboard api shape -> content types --------

function chicagoTodayUtc(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value);
    return Date.UTC(get("year"), get("month") - 1, get("day"));
  } catch {
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }
}
// day 1 = start date, same arithmetic as the canonical shell.
export function streakDay(startStr, now = new Date()) {
  if (!startStr) return null;
  const p = String(startStr).split("-").map(Number);
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return null;
  const n = Math.round((chicagoTodayUtc(now) - Date.UTC(p[0], p[1] - 1, p[2])) / 86400000) + 1;
  return n > 0 ? n : null;
}

const PRIORITY_RANK = { high: 0, normal: 1, none: 1, low: 2 };
function byPriority(a, b) {
  return (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
}

function groupRecords(data, audience, wantNeedsYou) {
  const out = [];
  for (const g of Array.isArray(data.groups) ? data.groups : []) {
    const items = (Array.isArray(g.items) ? g.items : [])
      .filter((it) => (it.status === "needs_you") === wantNeedsYou)
      .sort((a, b) => byPriority(a, b));
    for (const it of items) {
      const rec = {
        id: it.id,
        title: it.headline || it.title || "untitled",
        detail: it.summary || "",
        details: it.details || "",
        status: it.status, priority: it.priority || "none",
        date: it.date || "", group: g.area || "items",
      };
      if (g.note) rec.groupNote = g.note;
      if (g.tone) rec.groupTone = g.tone;
      if (it.source && typeof it.source === "object")
        rec.source = { label: it.source.label || "source", url: it.source.url || "" };
      if (audience === "authed") {
        rec.taskId = it.id;
        // authed-only affordances: dispatch form + status ride the record;
        // public mapping never copies them (and scrubPublic drops them too).
        rec.request = it.request || "";
        rec.dispatch_state = it.dispatch_state ?? null;
        rec.dispatch_job_id = it.dispatch_job_id ?? null;
        rec.dispatch_report = it.dispatch_report || "";
        rec.dispatch_updated_at = it.dispatch_updated_at ?? null;
      }
      out.push(rec);
    }
  }
  return out;
}

function legText(leg) {
  if (!leg || typeof leg !== "object") return "";
  const bits = [];
  if (leg.leave) bits.push(`leave ${leg.leave}`);
  if (leg.arrive) bits.push(`arrive ${leg.arrive}`);
  if (leg.route) bits.push(`bus ${leg.route}`);
  if (leg.realtime) bits.push("realtime");
  const chainLegs = Array.isArray(leg.legs) ? leg.legs : [];
  for (const l of chainLegs) {
    const route = l.route ? `bus ${l.route}` : (l.mode || "leg");
    bits.push(`${route} ${l.depart || ""}→${l.arrive || ""}`.trim());
  }
  return bits.join(" · ");
}
function chainText(chain) {
  if (!chain || typeof chain !== "object") return "";
  const bits = [];
  if (chain.leave) bits.push(`leave ${chain.leave}`);
  if (chain.arrive_at) bits.push(`arrive ${chain.arrive_at}`);
  for (const l of Array.isArray(chain.legs) ? chain.legs : []) {
    bits.push(`${l.route ? "bus " + l.route : (l.mode || "leg")} ${l.depart || ""}→${l.arrive || ""}`.trim());
  }
  if (chain.realtime) bits.push("realtime");
  return bits.join(" · ");
}

const AXIS_KEYS = {
  Cravings: "cravings", Anxiety: "anxiety", Depression: "depression",
  Discontent: "discontent", Satisfaction: "satisfaction", Comfort: "comfort",
  Inspiration: "inspiration", Contentment: "contentment",
};

/** oz 2026-12-29: a partial check-in plus an immediate follow-up is
 * one entry, not separate/empty rows. display-side join only — raw
 * records are never rewritten. adjacent records within 10 minutes
 * merge when at least one is partial (fewer than all axes scored,
 * incl. all-null process-only) and no scored axis conflicts. */
export const CHECKIN_MERGE_WINDOW_MS = 10 * 60 * 1000;
export function mergeCheckinPartials(records) {
  const msOf = (r) => {
    const t = Date.parse(r?.timestamp || (r?.date && r?.time ? `${r.date}T${r.time}:00` : r?.date || ""));
    return Number.isFinite(t) ? t : null;
  };
  const scored = (r) => Object.values(r?.values || {}).filter((v) => Number.isFinite(v)).length;
  const total = Object.keys(AXIS_KEYS).length;
  const joinText = (a, b) => [a, b].filter((s, i, arr) =>
    typeof s === "string" && s.trim() && arr.indexOf(s) === i).join("\n");
  const out = [];
  for (const rec of records) {
    const prev = out[out.length - 1];
    const prevMs = prev ? msOf(prev) : null, ms = msOf(rec);
    const changed = prev && Object.keys(AXIS_KEYS).some((dim) => {
      const k = AXIS_KEYS[dim];
      return Number.isFinite(prev.values?.[k]) && Number.isFinite(rec.values?.[k]) &&
        prev.values[k] !== rec.values[k];
    });
    // backend semantics (cads-api record_entry): full+full changed
    // is a separate measurement; anything partial joins, later wins.
    const mergeable = prev && prevMs !== null && ms !== null &&
      ms - prevMs >= 0 && ms - prevMs <= CHECKIN_MERGE_WINDOW_MS &&
      !(scored(prev) === total && scored(rec) === total && changed);
    if (!mergeable) { out.push(rec); continue; }
    for (const k of Object.values(AXIS_KEYS))
      if (Number.isFinite(rec.values?.[k])) prev.values[k] = rec.values[k];
    prev.context = { ...(prev.context || {}), ...(rec.context || {}) };
    const pems = {};
    for (const [k, v] of Object.entries({ ...(prev.pems || {}), ...(rec.pems || {}) }))
      if (typeof v === "string" && v.trim()) pems[k] = v;
    if (Object.keys(pems).length) prev.pems = pems; else delete prev.pems;
    const detail = joinText(prev.detail, rec.detail);
    if (detail) prev.detail = detail; else delete prev.detail;
    const process = joinText(prev.process, rec.process);
    if (process) prev.process = process; else delete prev.process;
    if (rec.problems?.length) prev.problems = [...(prev.problems || []), ...rec.problems];
    prev.mergedCount = (prev.mergedCount || 1) + 1;
  }
  return out;
}

/** dashboard api payload (authed full shape or public subset) -> binding
 * data for every content type the audience may see. pure; tested. */
export function mapDashboardPayload(data, { audience = "authed", now = new Date() } = {}) {
  const d = data && typeof data === "object" ? data : {};
  const out = {};
  const modules = Array.isArray(d.modules) ? d.modules : [];
  const streak = modules.find((m) => m && m.kind === "streak") || {};
  const sober = streakDay(streak.soberStart, now);
  const nic = streakDay(streak.nicotineStart, now);
  out["counter:streak"] = {
    value: sober,
    label: sober === 1 ? "day sober" : "days sober",
    secondary: nic != null ? `nicotine-free day ${nic}` : "",
    detail: [streak.soberStart ? `sober since ${streak.soberStart}` : "",
      streak.nicotineStart ? `nicotine-free since ${streak.nicotineStart}` : ""]
      .filter(Boolean).join(" · "),
  };

  const entries = Array.isArray(d.cadpems?.entries) ? d.cadpems.entries : [];
  const scoreOf = (e, dim) => {
    const bags = [e.scores, e.CADS, e.CAD, e];
    for (const bag of bags) {
      if (!bag || typeof bag !== "object") continue;
      for (const key of [dim, dim.toLowerCase(), dim === "Discontent" ? "Skip" : null].filter(Boolean)) {
        const v = bag[key];
        if (Number.isFinite(v)) return v;
      }
    }
    return null;
  };
  const contextOf = (e, dim) => {
    const bags = [e.CADS, e.CAD, e.scores, e];
    for (const bag of bags) {
      if (!bag || typeof bag !== "object") continue;
      for (const suffix of ["_context", "_note", "_addendum"]) {
        for (const key of [dim + suffix, dim.toLowerCase() + suffix,
          dim === "Discontent" ? "Skip" + suffix : null].filter(Boolean)) {
          if (typeof bag[key] === "string" && bag[key]) return bag[key];
        }
      }
    }
    return "";
  };
  out["checkins:axes"] = mergeCheckinPartials(entries.map((e) => {
    const values = {}; const context = {};
    for (const [dim, key] of Object.entries(AXIS_KEYS)) {
      values[key] = scoreOf(e, dim); // null = gap glyph + dash, never zero
      const ctx = contextOf(e, dim);
      if (ctx) context[key] = ctx;
    }
    const time = e.time || (typeof e.timestamp === "string" && e.timestamp.includes("T")
      ? e.timestamp.slice(11, 16) : "");
    const rec = { date: e.date, time, timestamp: e.timestamp || "", values, context,
      range: d.cadpems?.range || null, missed: d.cadpems?.missed || [] };
    if (typeof e.note === "string" && e.note) rec.detail = e.note;
    if (e.PEMS && typeof e.PEMS === "object") {
      const pems = Object.fromEntries(Object.entries(e.PEMS)
        .filter(([, v]) => typeof v === "string" && v.trim()));
      if (Object.keys(pems).length) rec.pems = pems;
    }
    if (typeof e.process === "string" && e.process) rec.process = e.process;
    if (Array.isArray(e.problems) && e.problems.length) rec.problems = e.problems;
    return rec;
  }));

  out["groups:needs-you"] = groupRecords(d, audience, true);
  out["groups:still-on-board"] = groupRecords(d, audience, false);

  const basics = [];
  if (sober != null) basics.push({ label: `Sober day ${sober}` });
  if (nic != null) basics.push({ label: `Nicotine-free day ${nic}` });
  for (const b of Array.isArray(d.basics) ? d.basics : []) {
    if (typeof b === "string" && !/sober|nicotine/i.test(b)) basics.push({ label: b });
  }
  out["basics:today"] = basics;

  out["modules:for-you"] = modules.filter((m) => m && m.kind !== "streak")
    .map((m) => ({ title: m.title || m.kind, detail: m.detail || "", source: m.kind || "for you" }));
  out["shared:with-you"] = (Array.isArray(d.shared) ? d.shared : [])
    .map((s) => ({ title: s.title || "", detail: s.detail || "", source: "shared" }));

  const agenda = d.agenda || {};
  out["agenda:coming-up"] = [
    ...(Array.isArray(agenda.today) ? agenda.today : [])
      .map((a) => ({ title: a.title || "", when: a.time ? `today ${a.time}` : "today", detail: a.detail || "" })),
    ...(Array.isArray(agenda.upcoming) ? agenda.upcoming : [])
      .map((a) => ({ title: a.title || "", when: a.date || "", detail: a.detail || "" })),
  ];

  const travelItems = Array.isArray(d.travel?.items) ? d.travel.items : [];
  out["travel:today"] = travelItems.map((it) => {
    const legs = [];
    const outText = legText(it.out) || chainText(it.chains?.[0]);
    const backText = legText(it.back) || chainText(it.return_chain);
    if (outText || it.out) legs.push({ label: "there", text: outText || "no verified bus plan",
      ...(it.out?.unverified ? { status: "unverified" } : {}) });
    if (backText || it.back) legs.push({ label: "back", text: backText || "bus time couldn't be verified",
      ...(it.back?.unverified || !backText ? { status: "unverified" } : {}) });
    const rec = {
      title: it.name || it.title || "trip",
      when: [it.start, it.end].filter(Boolean).join(" – "),
      place: it.place || "",
      legs,
      fallback: it.fallback || "",
    };
    if (audience === "authed" && typeof it.note === "string" && it.note) rec.detail = it.note;
    return rec;
  });

  out["projects:in-motion"] = (Array.isArray(d.projects) ? d.projects : []).map((p) => {
    const rec = { id: p.id, title: p.title || "", detail: p.where || p.summary || "",
      details: p.details || "", status: p.status, priority: p.priority || "none",
      tag: p.area || "", date: p.date || "", stall: p.stall || null };
    if (audience === "authed") {
      rec.taskId = p.id; rec.request = p.request || "";
      rec.dispatch_state = p.dispatch_state ?? null;
      rec.dispatch_job_id = p.dispatch_job_id ?? null;
      rec.dispatch_report = p.dispatch_report || "";
      rec.dispatch_updated_at = p.dispatch_updated_at ?? null;
    }
    return rec;
  });

  out["repos:all"] = (Array.isArray(d.github) ? d.github : []).map((r) => ({
    title: r.name || "", detail: r.description || "", source: r.language || "",
    time: r.commitDate || "",
    meta: [r.commitHash, r.commitMessage, r.branch].filter(Boolean).join(" · "),
    url: r.commitUrl || r.url || "",
  }));

  const digest = d.digest || {};
  const mapEdition = (edition) => {
    if (!edition || typeof edition !== "object") return null;
    const stories = Array.isArray(edition.stories) ? edition.stories : [];
    const dprojects = Array.isArray(edition.projects) ? edition.projects : [];
    return {
      date: edition.date || "", generatedAt: edition.generatedAt || "",
      overview: edition.overview || edition.summary || "",
      notes: edition.notes || null,
      stories: stories.map((st, i) => ({
        id: st.id || "", rank: Number.isFinite(st.rank) ? st.rank : i + 1,
        title: st.title || st.headline || "", detail: st.summary || st.detail || "",
        source: st.source || "digest", keyDetail: st.keyDetail || "",
        discussionUrl: st.discussionUrl || "", category: st.category || "",
        meta: [st.points != null ? `${st.points} points` : "",
          st.comments != null ? `${st.comments} comments` : "", st.meta || ""]
          .filter(Boolean).join(" · "),
        url: st.url || "",
      })),
      projects: dprojects.map((pr) => ({
        id: pr.id || "", title: pr.title || pr.name || "",
        detail: pr.summary || pr.detail || pr.description || "", url: pr.url || "",
      })),
    };
  };
  const editions = [mapEdition(digest.previousEdition), mapEdition(digest.edition)].filter(Boolean);
  const current = editions[editions.length - 1] || mapEdition({});
  out["digest:edition"] = { ...current, editions,
    stories: current.stories, projects: current.projects };
  out["digest:stories"] = current.stories;
  out["digest:projects"] = current.projects;
  out["digest:archive"] = (Array.isArray(digest.archive) ? digest.archive : []).map((a) => {
    if (typeof a === "string") return { label: a, date: a };
    const sc = a.storyCount ?? (Array.isArray(a.stories) ? a.stories.length : a.stories);
    const pc = a.projectCount ?? (Array.isArray(a.projects) ? a.projects.length : a.projects);
    return { date: a.date || "", storyCount: sc ?? null, projectCount: pc ?? null,
      overview: a.overview || "",
      label: [a.date || "", sc != null ? `${sc} stories` : "",
        pc != null ? `${pc} projects` : ""].filter(Boolean).join(" · ") };
  });

  out["digest:edition"].archive = out["digest:archive"];
  const cw = d.crossword || {};
  out["crossword:today"] = {
    date: cw.date || "",
    grid: Array.isArray(cw.grid) ? cw.grid : [],
    across: Array.isArray(cw.across) ? cw.across : [],
    down: Array.isArray(cw.down) ? cw.down : [],
  };

  if (audience === "authed") {
    const a = d.affect;
    if (a && a.available && a.percentages) {
      const rec = {
        available: "yes",
        mode: a.shadow ? `${a.mode || "shadow"} (shadow)` : (a.mode || ""),
        stale: a.stale ? "stale" : "fresh",
        generatedAt: a.generatedAt || "",
      };
      for (const [dim, pct] of Object.entries(a.percentages)) {
        rec[dim === "unexamined_agreement" ? "agreement" : dim] = `${pct}%`;
      }
      rec.crossings = (a.crossings || []).map((c) => c.text).join("; ") || "none";
      if (a.rulesInForce?.length) rec.rules = a.rulesInForce.join("; ");
      if (a.note) rec.note = a.note;
      out["affect:readout"] = rec;
    } else {
      out["affect:readout"] = {
        available: "no",
        detail: `state unavailable, last read ${a?.lastReadAt || "never"}`,
      };
    }
  }
  return out;
}

// ---------- async resolution with per-binding ttl cache + last-good -----

const bindingCache = new Map(); // key -> {data, fetchedAt, providerId}
const payloadCache = new Map(); // key -> {payload, fetchedAt}

export function _clearProviderCache() {
  bindingCache.clear();
  payloadCache.clear();
}

async function fetchFeed(instance, provider, st, { env, fetchImpl }) {
  if (provider.id === "blog-api") {
    const url = st.config.feedUrl || env.BLOG_POSTS_URL || "https://api.casuconsulto.click/blog/posts.json";
    const res = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`blog api -> ${res.status}`);
    const body = await res.json();
    if (!body || !Array.isArray(body.posts)) throw new Error("blog api bad payload");
    return body;
  }
  const feedUrl = st.config.feedUrl || env.DASHBOARD_PRODUCER_URL ||
    "http://127.0.0.1:8145/api/dashboard/producer-feed";
  const scope = provider.scope === "public" ? "public" : "authed";
  const url = feedUrl + (feedUrl.includes("?") ? "&" : "?") + "scope=" + scope;
  const token = st.credentialRef?.kind === "server-env" ? env[st.credentialRef.ref] : null;
  if (!token) throw new Error(`provider "${provider.id}" credential ref ${st.credentialRef?.ref || "(none)"} not present in server env`);
  const headers = { authorization: `Bearer ${token}`, accept: "application/json" };
  const hostHeader = st.config.hostHeader || env.DASHBOARD_PRODUCER_HOST;
  if (hostHeader) headers.host = hostHeader;
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`producer feed ${scope} -> ${res.status}`);
  const body = await res.json();
  if (!body || body.ok !== true || !body.data) throw new Error("producer feed bad payload");
  return body;
}

/** resolve every binding in the doc for an audience.
 * localData: dataByBinding output for local-tasks bindings (server-owned).
 * returns {data, meta} where meta[binding] = {provider, state, stale?,
 * error?, fetchedAt?}. public audience never fetches the authed provider:
 * authed content types are simply absent from data (unit not rendered
 * publicly by the caller, or renders its no-data words if forced). */
export async function resolveBindings(instance, doc, {
  audience = "authed", localData = {}, env = process.env,
  fetchImpl = fetch, now = Date.now(), onHealth = null,
} = {}) {
  const units = (doc?.panes || []).flatMap((p) => p.units || []);
  const bindings = [...new Set(units.map((u) => u.binding).filter(Boolean))];
  const data = {};
  const meta = {};
  const neededProviders = new Map(); // providerId -> [bindings]
  for (const binding of bindings) {
    const provider = providerForBinding(binding, audience);
    if (!provider) {
      meta[binding] = { provider: null, state: "not-public",
        error: `binding "${binding}" is authed-only and is not fetched for public view` };
      continue;
    }
    if (provider.id === "local-tasks") {
      if (binding in localData) data[binding] = localData[binding];
      meta[binding] = { provider: provider.id, state: "ready" };
      continue;
    }
    if (!neededProviders.has(provider.id)) neededProviders.set(provider.id, []);
    neededProviders.get(provider.id).push(binding);
  }

  for (const [providerId, providerBindings] of neededProviders) {
    const provider = PROVIDERS[providerId];
    const st = providerState(instance, providerId, env);
    const cacheKey = `${instance.id}:${providerId}`;
    const fresh = providerBindings.every((b) => {
      const hit = bindingCache.get(`${cacheKey}:${b}`);
      return hit && now - hit.fetchedAt < provider.ttlMs;
    });
    if (fresh) {
      for (const b of providerBindings) {
        const hit = bindingCache.get(`${cacheKey}:${b}`);
        data[b] = hit.data;
        meta[b] = { provider: providerId, state: st.state, fetchedAt: new Date(hit.fetchedAt).toISOString() };
      }
      continue;
    }
    if (st.state !== "ready" && st.state !== "degraded") {
      for (const b of providerBindings) {
        const hit = bindingCache.get(`${cacheKey}:${b}`);
        if (hit) {
          data[b] = hit.data;
          meta[b] = { provider: providerId, state: st.state, stale: true,
            error: `provider "${providerId}" is ${st.state}; showing last-good data` };
        } else {
          meta[b] = { provider: providerId, state: st.state,
            error: `provider "${providerId}" is ${st.state} — set it up in the builder (providers)` };
        }
      }
      continue;
    }
    try {
      const payloadHit = payloadCache.get(cacheKey);
      let body;
      if (payloadHit && now - payloadHit.fetchedAt < provider.ttlMs) {
        body = payloadHit.body;
      } else {
        body = await fetchFeed(instance, provider, st, { env, fetchImpl });
        payloadCache.set(cacheKey, { body, fetchedAt: now });
      }
      const mapped = providerId === "blog-api"
        ? { "blog:dailies": (Array.isArray(body.posts) ? body.posts : [])
            .filter((p) => p && p.kind === "daily")
            .slice(0, 7)
            .map((p) => ({ title: p.title || "untitled", detail: String(p.body || "").split("\n")[0].slice(0, 220),
              source: p.author || "tacitus", time: p.date || "",
              url: `https://blog.casuconsulto.click/posts/${p.slug || ""}/` })) }
        : mapDashboardPayload(body.data, { audience, now: new Date(now) });
      for (const b of providerBindings) {
        let value = mapped[b];
        if (audience === "public") value = scrubPublic(value);
        if (value !== undefined) {
          data[b] = value;
          bindingCache.set(`${cacheKey}:${b}`, { data: value, fetchedAt: now, providerId });
        }
        meta[b] = { provider: providerId, state: st.state === "degraded" ? "degraded" : "ready",
          stale: st.state === "degraded" || undefined,
          fetchedAt: new Date(now).toISOString(),
          liveness: body.meta || null };
      }
      if (onHealth) onHealth(providerId, { ok: true, at: new Date(now).toISOString() }, "ready");
    } catch (err) {
      const message = String(err?.message || err);
      for (const b of providerBindings) {
        const hit = bindingCache.get(`${cacheKey}:${b}`);
        if (hit) {
          data[b] = hit.data; // last-good, stale-marked in words by the caller
          meta[b] = { provider: providerId, state: "degraded", stale: true,
            error: `provider "${providerId}" fetch failed (${message}); showing last-good data from ${new Date(hit.fetchedAt).toISOString()}` };
        } else {
          meta[b] = { provider: providerId, state: "degraded",
            error: `provider "${providerId}" fetch failed (${message}); no last-good data yet` };
        }
      }
      if (onHealth) onHealth(providerId, { ok: false, at: new Date(now).toISOString(), reason: message }, "degraded");
    }
  }
  return { data, meta };
}
