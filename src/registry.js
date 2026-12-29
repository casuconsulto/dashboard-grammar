// dashboard grammar v1, slice b: global component registry.
//
// one structural registry layer, extended from casu src/components.js
// patterns (read, not edited): caps-style documentation fields
// (purpose/when/how/shadow), dispatch by id with fail-loud unknown
// ids, esc() so data is never markup, data-search attrs for global
// search, status as glyph + text (never color alone — protanomaly),
// unit tabs/sections, catalog -> reader.
//
// each global entry:
//   { id, purpose, when, how, shadow, dataShape,
//     settings: { name: {type, default, label} },
//     render(data, settings) -> html string (escaped) }
//
// data shapes (grammar.js SHAPES):
//   list-of-records  array of plain objects
//   series           array of {label, value} (bare numbers allowed)
//   count            number, or {value, label?, status?}
//   record           one plain object
//
// tenant overlay components merge at render via mergeOverlay and
// cannot shadow a global id (fail loud). promotion of an overlay
// component to global is a later deliberate act.
//
// server-slice api (exact export names):
//   globalRegistry (aliases: registry, COMPONENTS),
//   mergeOverlay(global, overlay),
//   STATUS_GLYPHS, statusLabel(state, text), esc, searchAttrs,
//   renderComponent(id, data, settings, registry?),
//   componentDocs(registry?)

import { esc, mergeRegistries, GrammarError } from "./grammar.js";

export { esc };

/** merge tenant overlay onto global registry, refusing shadow. */
export const mergeOverlay = mergeRegistries;

/** searchable item attrs: global search matches on data-search text.
 * (same contract as casu components.js search-filter.) */
export const searchAttrs = (text) => `data-search-item data-search="${esc(String(text).toLowerCase())}"`;

/** status language: glyph + text, never color alone.
 * (same glyph set as casu components.js status-language.) */
export const STATUS_GLYPHS = { ok: "●", warn: "◆", bad: "▲", info: "■", reference: "▸" };
export function statusLabel(state, text) {
  const glyph = STATUS_GLYPHS[state];
  if (!glyph) throw new GrammarError(`unknown status state: ${state} (known: ${Object.keys(STATUS_GLYPHS).join(", ")})`);
  return `${glyph} ${text}`;
}

/** data-driven status words -> glyph state. unknown words degrade
 * to info + the word itself; data never throws the page away. */
const STATUS_WORDS = {
  ok: "ok", done: "ok", complete: "ok", live: "ok", healthy: "ok",
  warn: "warn", warning: "warn", overdue: "warn", stale: "warn", waiting: "warn",
  bad: "bad", blocked: "bad", failed: "bad", error: "bad", down: "bad",
  info: "info", doing: "info", active: "info", open: "info",
  todo: "reference", queued: "reference", reference: "reference", note: "reference",
};
export function statusText(status) {
  const word = String(status ?? "").trim().toLowerCase();
  if (!word) return "";
  return statusLabel(STATUS_WORDS[word] ?? "info", word);
}

const asList = (data) => (Array.isArray(data) ? data : []);
const limitOf = (settings, fallback) => {
  const n = settings?.limit;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};
const emptyHtml = (settings, fallback) =>
  `<p class="dg-empty">${esc(statusLabel("reference", settings?.emptyText || fallback))}</p>`;
const titleOf = (r) => r?.title ?? r?.label ?? r?.name ?? r?.id ?? "untitled";
const detailOf = (r) => r?.detail ?? r?.note ?? r?.summary ?? r?.text ?? "";

function taskList(data, settings = {}) {
  let rows = asList(data);
  if (settings.showDone === false)
    rows = rows.filter((r) => String(r?.status ?? "").toLowerCase() !== "done");
  rows = rows.slice(0, limitOf(settings, 50));
  if (!rows.length) return emptyHtml(settings, "nothing here");
  const items = rows.map((r) => {
    const status = String(r?.status ?? "todo").toLowerCase();
    const done = status === "done";
    const detail = detailOf(r);
    const meta = [statusText(status), r?.due ? `due ${r.due}` : ""].filter(Boolean).join(" · ");
    return `<li class="dg-row" ${searchAttrs(`${titleOf(r)} ${detail} ${status}`)}>` +
      `<label class="dg-task"><input type="checkbox" data-task-id="${esc(r?.id ?? titleOf(r))}"${done ? " checked" : ""}>` +
      `<span class="dg-row-title">${esc(titleOf(r))}</span></label>` +
      (detail ? `<span class="dg-row-detail">${esc(detail)}</span>` : "") +
      `<span class="dg-row-meta">${esc(meta)}</span></li>`;
  }).join("");
  return `<ul class="dg-list dg-task-list">${items}</ul>`;
}

function catalogReader(data, settings = {}) {
  const kind = settings.kind || "entries";
  const rows = asList(data).slice(0, limitOf(settings, 100));
  if (!rows.length) return emptyHtml(settings, `no ${kind} yet`);
  const catalog = rows.map((e) =>
    `<button type="button" class="dg-catalog-row" data-catalog-open="${esc(kind)}:${esc(e?.id ?? titleOf(e))}" ` +
    `${searchAttrs(`${kind} ${e?.id ?? ""} ${titleOf(e)} ${e?.summary ?? ""} ${e?.body ?? ""}`)}>` +
    `<span class="dg-row-title">${esc(titleOf(e))}</span>` +
    (e?.summary ? `<span class="dg-row-detail">${esc(e.summary)}</span>` : "") +
    (e?.status ? `<span class="dg-row-meta">${esc(statusText(e.status))}</span>` : "") +
    `</button>`).join("");
  // body is data, so it is escaped text here — unlike casu's
  // catalog-reader, whose body is trusted host markup. tenant data
  // is never markup.
  const readers = rows.map((e) =>
    `<article class="dg-reader" data-reader="${esc(kind)}:${esc(e?.id ?? titleOf(e))}" hidden>` +
    `<button type="button" data-catalog-back="${esc(kind)}">← ${esc(kind)}</button>` +
    `<h3>${esc(titleOf(e))}</h3>` +
    (e?.status ? `<p class="dg-row-meta">${esc(statusText(e.status))}</p>` : "") +
    `<p>${esc(e?.body ?? e?.summary ?? "")}</p></article>`).join("");
  return `<div class="dg-catalog-wrap" data-catalog="${esc(kind)}">` +
    `<div class="dg-catalog" data-catalog-list="${esc(kind)}">${catalog}</div>${readers}</div>`;
}

function countCard(data, settings = {}) {
  const value = typeof data === "number" ? data : data?.value;
  const label = settings.label || (typeof data === "object" ? data?.label : "") || "count";
  const status = typeof data === "object" ? data?.status : settings.status;
  if (!Number.isFinite(value))
    return `<div class="dg-count" ${searchAttrs(label)}><span class="dg-count-label">${esc(label)}</span>` +
      `<span class="dg-count-value">${esc(statusLabel("warn", "no data"))}</span></div>`;
  return `<div class="dg-count" ${searchAttrs(`${label} ${value}`)}>` +
    `<span class="dg-count-label">${esc(label)}</span>` +
    `<span class="dg-count-value">${esc(value)}${settings.suffix ? esc(settings.suffix) : ""}</span>` +
    (status ? `<span class="dg-row-meta">${esc(statusText(status))}</span>` : "") +
    `</div>`;
}

function seriesChart(data, settings = {}) {
  const points = asList(data).map((p, i) =>
    typeof p === "number"
      ? { label: String(i + 1), value: p }
      : { label: String(p?.label ?? i + 1), value: Number(p?.value) }
  ).filter((p) => Number.isFinite(p.value));
  if (!points.length) return emptyHtml(settings, "no series data");
  const max = Math.max(...points.map((p) => Math.abs(p.value)), 1);
  const barH = 18, gap = 6, labelW = 88, valueW = 44, chartW = 220;
  const width = labelW + chartW + valueW;
  const height = points.length * (barH + gap);
  // bars carry a hatch pattern plus printed label and value, so the
  // chart reads without color: length, pattern, and numbers.
  const bars = points.map((p, i) => {
    const y = i * (barH + gap);
    const w = Math.max(1, Math.round((Math.abs(p.value) / max) * chartW));
    return `<text x="0" y="${y + barH - 5}" class="dg-svg-label">${esc(p.label)}</text>` +
      `<rect x="${labelW}" y="${y}" width="${w}" height="${barH}" fill="url(#dg-hatch)" stroke="currentColor"></rect>` +
      `<text x="${labelW + w + 6}" y="${y + barH - 5}" class="dg-svg-value">${esc(p.value)}</text>`;
  }).join("");
  const summary = points.map((p) => `${p.label}: ${p.value}`).join(", ");
  return `<figure class="dg-series" ${searchAttrs(summary)}>` +
    `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(summary)}" preserveAspectRatio="xMinYMin meet">` +
    `<defs><pattern id="dg-hatch" width="6" height="6" patternUnits="userSpaceOnUse">` +
    `<path d="M0 6 L6 0" stroke="currentColor" stroke-width="1.5"></path></pattern></defs>` +
    `${bars}</svg>` +
    (settings.showValues === false ? "" : `<figcaption class="dg-row-meta">${esc(summary)}</figcaption>`) +
    `</figure>`;
}

function recordCard(data, settings = {}) {
  const record = data && typeof data === "object" && !Array.isArray(data) ? data : null;
  if (!record || !Object.keys(record).length) return emptyHtml(settings, "no record");
  const fields = Array.isArray(settings.fields) && settings.fields.length
    ? settings.fields.filter((f) => f in record)
    : Object.keys(record);
  const rows = fields.map((field) => {
    const value = record[field];
    const shown = field === "status" ? statusText(value)
      : value !== null && typeof value === "object" ? JSON.stringify(value)
      : String(value ?? "");
    return `<div class="dg-field"><dt>${esc(field)}</dt><dd>${esc(shown)}</dd></div>`;
  }).join("");
  return `<dl class="dg-record" ${searchAttrs(fields.map((f) => `${f} ${record[f]}`).join(" "))}>${rows}</dl>`;
}

function unitTabs(data, settings = {}) {
  const units = asList(data).slice(0, limitOf(settings, 12));
  if (!units.length) return emptyHtml(settings, "no units");
  const idOf = (u, i) => String(u?.id ?? `unit-${i + 1}`);
  const bar = units.map((u, i) =>
    `<button type="button" role="tab" data-unit-tab="${esc(idOf(u, i))}" aria-selected="${i === 0}">${esc(u?.label ?? titleOf(u))}</button>`).join("");
  const panes = units.map((u, i) =>
    `<div data-unit-pane="${esc(idOf(u, i))}"${i === 0 ? "" : " hidden"} ` +
    `${searchAttrs(`${u?.label ?? ""} ${u?.text ?? u?.body ?? ""}`)}>` +
    (u?.status ? `<p class="dg-row-meta">${esc(statusText(u.status))}</p>` : "") +
    `<p>${esc(u?.text ?? u?.body ?? detailOf(u))}</p></div>`).join("");
  return `<div class="dg-unit-tabs" data-unit-tabs="${esc(settings.id || "units")}">` +
    `<div class="dg-tabbar" role="tablist">${bar}</div>${panes}</div>`;
}

// digest-list is kept alongside task-list because the interaction is
// genuinely different, not a reskin: task-list rows are actionable
// (checkbox, status, due — things to do), digest rows are read-only
// summary lines grouped by source with a timestamp (things that
// happened). merging them would force a mode flag on every row.
function digestList(data, settings = {}) {
  const rows = asList(data).slice(0, limitOf(settings, 50));
  if (!rows.length) return emptyHtml(settings, "nothing to digest");
  const line = (r) => {
    const meta = [r?.source, r?.time ?? r?.at, r?.status ? statusText(r.status) : ""].filter(Boolean).join(" · ");
    return `<li class="dg-row" ${searchAttrs(`${titleOf(r)} ${detailOf(r)} ${r?.source ?? ""}`)}>` +
      `<span class="dg-row-title">${esc(titleOf(r))}</span>` +
      (detailOf(r) ? `<span class="dg-row-detail">${esc(detailOf(r))}</span>` : "") +
      (meta ? `<span class="dg-row-meta">${esc(meta)}</span>` : "") + `</li>`;
  };
  if (settings.groupBySource === false)
    return `<ul class="dg-list dg-digest-list">${rows.map(line).join("")}</ul>`;
  const groups = new Map();
  for (const r of rows) {
    const source = String(r?.source ?? "digest");
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(r);
  }
  return [...groups.entries()].map(([source, group]) =>
    `<div class="dg-digest-group"><h3 class="dg-group-title">${esc(source)} (${group.length})</h3>` +
    `<ul class="dg-list dg-digest-list">${group.map(line).join("")}</ul></div>`).join("");
}

const commonSettings = {
  limit: { type: "number", default: 50, label: "max rows" },
  emptyText: { type: "string", default: "", label: "empty-state text" },
};

/** the global registry. tenant overlays merge onto this; they never
 * replace entries in it. */
export const globalRegistry = {
  "task-list": {
    id: "task-list",
    purpose: "actionable rows: checkbox, title, glyph+text status, due date",
    when: "things to do — needs-you lists, today lists, queues a person works through",
    how: "records {id?, title, status?, due?, detail?}; status words map to glyph+text; showDone:false hides finished rows",
    shadow: "read-only summary lines dressed as tasks (that is digest-list); color-alone urgency",
    dataShape: "list-of-records",
    settings: {
      limit: commonSettings.limit,
      emptyText: commonSettings.emptyText,
      showDone: { type: "boolean", default: true, label: "show done rows" },
    },
    render: taskList,
  },
  "catalog-reader": {
    id: "catalog-reader",
    purpose: "browse entries as compact rows, open one at a time in a reader, back to catalog",
    when: "library-shaped sets: projects, records, logs — finding data must not mean scrolling interface",
    how: "records {id, title, summary?, body?, status?}; body is escaped text, never markup; rows carry data-search attrs",
    shadow: "vertical expanding-card stack (interface-scrolling); reader content absent until fetch",
    dataShape: "list-of-records",
    settings: {
      limit: { type: "number", default: 100, label: "max entries" },
      emptyText: commonSettings.emptyText,
      kind: { type: "string", default: "entries", label: "catalog kind (hash/reader label)" },
    },
    render: catalogReader,
  },
  "count-card": {
    id: "count-card",
    purpose: "one number with its name and glyph+text status, counts in the open",
    when: "a single headline count: open tasks, unread, days, streaks",
    how: "count data is a number or {value, label?, status?}; missing data renders ◆ no data, never a silent zero",
    shadow: "bare number without a name; color-alone good/bad; fake zero for missing data",
    dataShape: "count",
    settings: {
      label: { type: "string", default: "", label: "count label" },
      suffix: { type: "string", default: "", label: "suffix after the number" },
      status: { type: "string", default: "", label: "status word" },
    },
    render: countCard,
  },
  "series-chart": {
    id: "series-chart",
    purpose: "labelled bar series readable without color: length, hatch pattern, printed values",
    when: "small series over time or category: per-day counts, weekly totals",
    how: "series points {label, value} (bare numbers allowed); svg scales to container width; caption repeats label: value pairs",
    shadow: "color-alone bars; axis-free sparkline with no numbers; chart that overflows a phone",
    dataShape: "series",
    settings: {
      showValues: { type: "boolean", default: true, label: "show value caption" },
      emptyText: commonSettings.emptyText,
    },
    render: seriesChart,
  },
  "record-card": {
    id: "record-card",
    purpose: "one record as labelled fields, status field as glyph+text",
    when: "a single thing in focus: current project, profile, focus item",
    how: "record object; settings.fields picks and orders fields, default is every field in order",
    shadow: "json dump as ui; unlabelled values; nested objects rendered as [object Object]",
    dataShape: "record",
    settings: {
      fields: { type: "array", default: [], label: "fields to show, in order" },
      emptyText: commonSettings.emptyText,
    },
    render: recordCard,
  },
  "unit-tabs": {
    id: "unit-tabs",
    purpose: "switch between parallel units with a tab bar instead of scrolling through chunks",
    when: "parallel buckets inside one unit: categories, hosts, time windows",
    how: "records {id?, label, text, status?}; first pane visible, rest in markup; text is escaped",
    shadow: "scroll-through-chunks of units; tabs that hide content from search",
    dataShape: "list-of-records",
    settings: {
      id: { type: "string", default: "units", label: "tab group id" },
      limit: { type: "number", default: 12, label: "max tabs" },
      emptyText: commonSettings.emptyText,
    },
    render: unitTabs,
  },
  "digest-list": {
    id: "digest-list",
    purpose: "read-only summary lines grouped by source, with timestamps — things that happened",
    when: "digests, activity, notifications already summarised; nothing here is actionable",
    how: "records {title, detail?, source?, time?, status?}; groupBySource:false flattens; no checkbox, by design",
    shadow: "tasks in digest clothing (that is task-list); ungrouped wall of lines from mixed sources",
    dataShape: "list-of-records",
    settings: {
      limit: commonSettings.limit,
      emptyText: commonSettings.emptyText,
      groupBySource: { type: "boolean", default: true, label: "group lines by source" },
    },
    render: digestList,
  },
};

/** aliases for server-slice convenience; globalRegistry is canonical. */
export const registry = globalRegistry;
export const COMPONENTS = globalRegistry;

/** render a component by id from a registry (default global).
 * unknown id fails loud, listing what is registered. */
export function renderComponent(id, data, settings = {}, registryMap = globalRegistry) {
  const entry = registryMap[id];
  if (!entry)
    throw new GrammarError(`unknown component "${id}" — registered components: ${Object.keys(registryMap).sort().join(", ")}`);
  return entry.render(data, settings);
}

/** documentation query: docs entries without render functions, for
 * builder palettes and mcp tool descriptions. */
export function componentDocs(registryMap = globalRegistry) {
  return Object.values(registryMap).map(({ render, ...docs }) => docs);
}
