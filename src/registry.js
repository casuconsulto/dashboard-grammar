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
  needs_you: "warn", stalled: "warn", unverified: "warn",
  bad: "bad", blocked: "bad", failed: "bad", error: "bad", down: "bad",
  info: "info", doing: "info", active: "info", open: "info", working: "info",
  todo: "reference", queued: "reference", reference: "reference", note: "reference",
  watching: "reference",
};
export function statusText(status) {
  const word = String(status ?? "").trim().toLowerCase();
  if (!word) return "";
  return statusLabel(STATUS_WORDS[word] ?? "info", word.replaceAll("_", " "));
}

/** priority as glyph + text, never color alone. normal is silent. */
export function priorityText(priority) {
  const word = String(priority ?? "").trim().toLowerCase();
  if (word === "high") return statusLabel("bad", "high priority");
  if (word === "low") return statusLabel("reference", "low priority");
  return "";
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
    const meta = [r?.source, r?.time ?? r?.at, r?.meta, r?.status ? statusText(r.status) : ""].filter(Boolean).join(" · ");
    const rank = Number.isFinite(r?.rank) ? `${r.rank}. ` : "";
    const title = r?.url
      ? `<a class="dg-row-title" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(rank + titleOf(r))}</a>`
      : `<span class="dg-row-title">${esc(rank + titleOf(r))}</span>`;
    return `<li class="dg-row" ${searchAttrs(`${titleOf(r)} ${detailOf(r)} ${r?.source ?? ""}`)}>` +
      title +
      (detailOf(r) ? `<span class="dg-row-detail">${esc(detailOf(r))}</span>` : "") +
      (meta ? `<span class="dg-row-meta">${esc(meta)}</span>` : "") + `</li>`;
  };
  if (settings.layout === "repo") {
    // original repo row: name + language + date on top line,
    // description full width below, commit meta last (ellipsis).
    const repoLine = (r) => {
      const title = r?.url
        ? `<a class="dg-row-title" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(titleOf(r))}</a>`
        : `<span class="dg-row-title">${esc(titleOf(r))}</span>`;
      return `<li class="dg-repo-row" ${searchAttrs(`${titleOf(r)} ${detailOf(r)} ${r?.source ?? ""}`)}>` +
        `<div class="dg-repo-top">${title}` +
        (r?.source ? `<span class="dg-repo-lang">${esc(r.source)}</span>` : "") +
        (r?.time ? `<span class="dg-repo-date">${esc(r.time)}</span>` : "") + `</div>` +
        (detailOf(r) ? `<div class="dg-repo-desc">${esc(detailOf(r))}</div>` : "") +
        (r?.meta ? `<div class="dg-repo-meta">${esc(r.meta)}</div>` : "") + `</li>`;
    };
    return `<ul class="dg-list dg-repo-list">${rows.map(repoLine).join("")}</ul>`;
  }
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

// ---- parity units (slice a): generic section shapes the host
// dashboard's information architecture needs, named for what they
// do, not for any one tenant. bespoke tenant forms of counter-hero
// and multi-axis-series live in that tenant's overlay, delegating
// to these generalized renders with tenant settings.

const rowMeta = (r) => [r?.status ? statusText(r.status) : "", priorityText(r?.priority),
  r?.tag ?? r?.area ?? "", r?.date ?? r?.due ?? ""].filter(Boolean).join(" · ");
const rowPills = (r) => {
  const pills = [];
  if (r?.status) pills.push(`<span class="dg-status-pill" data-status="${esc(r.status)}">${esc(statusText(r.status))}</span>`);
  if (r?.priority === "high" || r?.priority === "low")
    pills.push(`<span class="dg-status-pill" data-priority="${esc(r.priority)}">${esc(priorityText(r.priority))}</span>`);
  if (r?.dispatch_state) pills.push(`<span class="dg-status-pill" data-dispatch="${esc(r.dispatch_state)}">■ dispatch: ${esc(r.dispatch_state)}</span>`);
  if (r?.date ?? r?.due) pills.push(`<span class="dg-row-meta">${esc(r.date ?? r.due)}</span>`);
  return pills.length ? `<span class="dg-row-pills">${pills.join("")}</span>` : "";
};

function groupedList(data, settings = {}) {
  const rows = asList(data);
  if (!rows.length) return emptyHtml(settings, "nothing here");
  const perGroup = limitOf(settings, 5);
  const groups = new Map();
  for (const r of rows) {
    const group = String(r?.group ?? r?.area ?? "items");
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(r);
  }
  const variant = settings.variant === "board" ? "board" : "cards";
  return `<div class="dg-grouped dg-grouped-${variant}">` + [...groups.entries()].map(([group, items]) => {
    const shown = items;
    const note = items.find((r) => r?.groupNote)?.groupNote;
    const lines = shown.map((r, ri) =>
      `<li class="dg-row"${ri >= perGroup ? " hidden data-expandable-row" : ""} ${searchAttrs(`${group} ${titleOf(r)} ${detailOf(r)} ${r?.status ?? ""}`)}>` +
      (r?.taskId
        ? `<button type="button" class="dg-row-title dg-entry-open" data-entry-open="${esc(r.taskId)}" aria-haspopup="dialog">${esc(titleOf(r))}</button>`
        : `<span class="dg-row-title">${esc(titleOf(r))}</span>`) +
      (detailOf(r) ? `<span class="dg-row-detail dg-clamp">${esc(detailOf(r))}</span>` : "") +
      rowPills(r) + `</li>`).join("");
    const more = items.length > perGroup
      ? `<p><button type="button" class="dg-expand" data-expand-rows aria-expanded="false" data-more-label="▸ show ${items.length - perGroup} more">▸ show ${items.length - perGroup} more</button></p>` : "";
    const tone = items.find((r) => r?.groupTone)?.groupTone || "";
    return `<div class="dg-digest-group" data-group="${esc(group)}">` +
      `<button type="button" class="dg-group-head" data-group-collapse aria-expanded="true">` +
      `<span class="dg-isq ${esc(tone)}" aria-hidden="true">▸</span>` +
      `<span class="dg-group-title">${esc(group)}</span>` +
      `<span class="dg-unit-count">${items.length} ${items.length === 1 ? "item" : "items"}</span>` +
      `<span class="dg-chev" aria-hidden="true">▾</span></button>` +
      `<div data-group-body><ul class="dg-list dg-grouped-list">${lines}</ul>${more}` +
      (note ? `<p class="dg-row-detail dg-group-note">${esc(note)}</p>` : "") + `</div></div>`;
  }).join("") + `</div>`;
}

function workList(data, settings = {}) {
  const allRows = asList(data);
  const rows = allRows;
  if (!rows.length) return emptyHtml(settings, "no work in motion");
  const total = allRows.length;
  const shownLimit = limitOf(settings, 20);
  const lines = rows.map((r, ri) => {
    const note = r?.note ?? r?.stall;
    const noteLabel = settings.noteLabel || (r?.stall ? "stalled" : "note");
    return `<li class="dg-row"${ri >= shownLimit ? " hidden data-expandable-row" : ""} ${searchAttrs(`${titleOf(r)} ${detailOf(r)} ${r?.status ?? ""} ${r?.tag ?? r?.area ?? ""}`)}>` +
      (r?.taskId
        ? `<button type="button" class="dg-row-title dg-entry-open" data-entry-open="${esc(r.taskId)}" aria-haspopup="dialog">${esc(titleOf(r))}</button>`
        : `<span class="dg-row-title">${esc(titleOf(r))}</span>`) +
      (detailOf(r) ? `<span class="dg-row-detail">${esc(detailOf(r))}</span>` : "") +
      (note ? `<span class="dg-row-detail">${esc(statusLabel("warn", `${noteLabel}: ${note}`))}</span>` : "") +
      (rowMeta(r) ? `<span class="dg-row-meta">${esc(rowMeta(r))}</span>` : "") + `</li>`;
  }).join("");
  const more = total > shownLimit
    ? `<p><button type="button" class="dg-expand" data-expand-rows aria-expanded="false">▸ ${total - shownLimit} more</button></p>` : "";
  return `<ul class="dg-list dg-work-list">${lines}</ul>${more}`;
}

function upcomingList(data, settings = {}) {
  const rows = asList(data).slice(0, limitOf(settings, 20));
  if (!rows.length) return emptyHtml(settings, "nothing coming up");
  const lines = rows.map((r) => {
    const when = r?.when ?? [r?.date, r?.time].filter(Boolean).join(" ") ??
      [r?.start, r?.end].filter(Boolean).join(" – ");
    const legRows = asList(r?.legs);
    if (legRows.length) {
      // original travel row: name + time top, place below, each leg
      // its own line with direction pill, fallback last. stacked,
      // never column-bunched flex.
      const legs = legRows.map((leg) =>
        `<div class="dg-tv-leg"><span class="dg-tv-dir">${esc(statusLabel(leg?.status === "unverified" ? "warn" : "reference", leg?.label ?? "leg"))}</span>` +
        `<span>${esc(leg?.text ?? "")}</span></div>`).join("");
      return `<li class="dg-tv-row" ${searchAttrs(`${titleOf(r)} ${detailOf(r)} ${when}`)}>` +
        `<div class="dg-tv-top"><span class="dg-tv-name">${esc(titleOf(r))}</span>` +
        (when ? `<span class="dg-tv-time">${esc(when)}</span>` : "") + `</div>` +
        (r?.place ? `<div class="dg-tv-place">${esc(r.place)}</div>` : "") +
        (detailOf(r) ? `<div class="dg-tv-place">${esc(detailOf(r))}</div>` : "") +
        legs +
        (r?.fallback ? `<div class="dg-tv-fallback">${esc(statusLabel("info", `fallback: ${r.fallback}`))}</div>` : "") +
        `</li>`;
    }
    return `<li class="dg-row" ${searchAttrs(`${titleOf(r)} ${detailOf(r)} ${when}`)}>` +
      (when ? `<span class="dg-row-meta">${esc(when)}</span>` : "") +
      `<span class="dg-row-title">${esc(titleOf(r))}</span>` +
      (r?.place ? `<span class="dg-row-detail">${esc(r.place)}</span>` : "") +
      (detailOf(r) ? `<span class="dg-row-detail">${esc(detailOf(r))}</span>` : "") +
      (r?.fallback ? `<span class="dg-row-detail">${esc(statusLabel("info", `fallback: ${r.fallback}`))}</span>` : "") +
      `</li>`;
  }).join("");
  return `<ul class="dg-list dg-upcoming-list">${lines}</ul>`;
}

function chipRow(data, settings = {}) {
  const rows = asList(data);
  if (!rows.length) return emptyHtml(settings, "nothing here");
  const shown = rows.slice(0, limitOf(settings, 8));
  const chips = shown.map((r) => {
    const label = typeof r === "string" ? r : (r?.label ?? titleOf(r));
    return `<span class="dg-pill" ${searchAttrs(label)}>${esc(statusLabel("reference", label))}</span>`;
  }).join("");
  const more = rows.length > shown.length
    ? `<span class="dg-pill">${esc(statusLabel("info", `+ ${rows.length - shown.length} more`))}</span>` : "";
  return `<div class="dg-chip-row">${chips}${more}</div>`;
}

/** generalized counter hero: one headline number with its label,
 * an optional secondary counter line, and a detail line. the
 * producer computes the value (e.g. days since a start date);
 * the unit only renders declared data. missing value is ◆ no
 * data, never a silent zero. */
function counterHero(data, settings = {}) {
  const record = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const label = settings.label || record.label || "count";
  if (!Number.isFinite(record.value))
    return `<div class="dg-hero" ${searchAttrs(label)}><span class="dg-hero-value">${esc(statusLabel("warn", "no data"))}</span>` +
      `<span class="dg-hero-label">${esc(label)}</span></div>`;
  const secondary = record.secondary ??
    (Number.isFinite(record.secondaryValue)
      ? `${settings.secondaryLabel || record.secondaryLabel || "also"} ${record.secondaryValue}` : "");
  return `<div class="dg-hero" ${searchAttrs(`${label} ${record.value} ${secondary}`)}>` +
    `<span class="dg-hero-value">${esc(record.value)}</span>` +
    `<span class="dg-hero-label">${esc(label)}</span>` +
    (secondary ? `<span class="dg-hero-secondary">${esc(secondary)}</span>` : "") +
    (record.detail ? `<span class="dg-row-detail">${esc(record.detail)}</span>` : "") +
    (record.status ? `<span class="dg-row-meta">${esc(statusText(record.status))}</span>` : "") +
    `</div>`;
}

/** generalized multi-axis series: repeated check-in records, each
 * scoring some of several declared axes on one scale. axes carry
 * glyph + label + polarity in settings (tenant taxonomy is data,
 * not code). positive axes plot in the top half, negative in the
 * bottom, both 0 at the split to max at the edge. a missing score
 * is a gap, never a zero: lines break, chips read —. axes are
 * told apart by glyph, label, and dash pattern, never color alone. */
const AXIS_DASHES = ["", "7 3", "2 3", "11 3 2 3", "4 2 1 2", "9 4", "3 3 9 3", "1 3"];
function multiAxisSeries(data, settings = {}) {
  const axes = asList(settings.axes).filter((a) => a && a.key && a.label);
  if (!axes.length) return emptyHtml(settings, "no axes declared");
  const max = Number.isFinite(settings.max) && settings.max > 0 ? settings.max : 10;
  const entries = asList(data).slice(-limitOf(settings, 30));
  if (!entries.length) return emptyHtml(settings, "no check-ins yet");
  const valueOf = (entry, axis) => {
    const v = entry?.values?.[axis.key];
    return Number.isFinite(v) ? v : null;
  };
  const latest = axes.map((axis) => {
    let found = null;
    for (const entry of entries) {
      const v = valueOf(entry, axis);
      if (v !== null) found = { v, date: entry?.date ?? "" };
    }
    return found;
  });
  // readout cells: big value over glyph + label + scale, the
  // battery readout form. glyph and label stay in the text, so the
  // cell reads without colour; hub structure styles the cells as a
  // 4-wide readout grid, default structure as pills in a row.
  const chips = axes.map((axis, i) => {
    const glyph = axis.glyph || "▸";
    const value = latest[i] ? String(latest[i].v) : "—";
    const shown = `${value} / ${max}`;
    return `<button type="button" class="dg-pill dg-readout-cell" data-axis="${esc(axis.key)}" data-axis-solo="${esc(axis.key)}" aria-pressed="false" data-polarity="${esc(axis.polarity || "pos")}" ${searchAttrs(`${axis.label} ${shown}`)}>` +
      `<b class="dg-readout-value">${esc(value)}</b>` +
      `<span class="dg-readout-label"><span class="dg-swatch" style="background:${esc(axis.color || "currentColor")}"></span>${esc(glyph)} ${esc(axis.label)} / ${esc(max)}</span></button>`;
  }).join("");
  const pos = axes.filter((a) => a.polarity !== "neg");
  const neg = axes.filter((a) => a.polarity === "neg");
  const width = 880, halfH = 164, splitY = pos.length && neg.length ? halfH + 16 : halfH;
  const height = (pos.length && neg.length ? halfH * 2 + 32 : halfH) + 24;
  const msOf = (entry) => {
    const t = Date.parse(entry?.timestamp || entry?.date || "");
    return Number.isFinite(t) ? t : null;
  };
  const times = entries.map(msOf).filter((t) => t !== null);
  const t0 = times.length ? Math.min(...times) : 0;
  const t1 = times.length ? Math.max(...times) : 1;
  const x = (i) => {
    const t = msOf(entries[i]);
    if (t === null || t1 <= t0)
      return entries.length === 1 ? width / 2 : 44 + (i / (entries.length - 1)) * (width - 56);
    return 44 + ((t - t0) / (t1 - t0)) * (width - 56);
  };
  const yFor = (axis, v) => axis.polarity === "neg"
    ? splitY + 14 + (v / max) * (halfH - 20)
    : splitY - (v / max) * (halfH - 20);
  let svg = `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" ` +
    `aria-label="${esc(axes.map((a, i) => `${a.label} latest ${latest[i] ? latest[i].v : "no data"}`).join(", "))}" ` +
    `preserveAspectRatio="xMinYMin meet">`;
  for (const v of [0, max * .2, max * .4, max * .6, max * .8, max]) {
    if (pos.length) svg += `<text x="30" y="${yFor(pos[0], v) + 4}" class="dg-svg-label" text-anchor="end">${esc(v)}</text>` +
      `<line x1="44" y1="${yFor(pos[0], v)}" x2="${width - 12}" y2="${yFor(pos[0], v)}" stroke="currentColor" stroke-opacity=".25"></line>`;
    if (neg.length) svg += `<text x="30" y="${yFor(neg[0], v) + 4}" class="dg-svg-label" text-anchor="end">${esc(v)}</text>` +
      `<line x1="44" y1="${yFor(neg[0], v)}" x2="${width - 12}" y2="${yFor(neg[0], v)}" stroke="currentColor" stroke-opacity=".25"></line>`;
  }
  svg += `<line x1="44" y1="${splitY}" x2="${width - 12}" y2="${splitY}" stroke="currentColor"></line>`;
  axes.forEach((axis, axisIndex) => {
    const dash = AXIS_DASHES[axisIndex % AXIS_DASHES.length];
    let run = [];
    let prevMs = null;
    const flush = () => {
      if (run.length > 1)
        svg += `<polyline points="${run.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")}" fill="none" ` +
          `data-axis-series="${esc(axis.key)}" stroke="${esc(axis.color || "currentColor")}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ""}></polyline>`;
      run = [];
    };
    entries.forEach((entry, i) => {
      const v = valueOf(entry, axis);
      if (v === null) return; // partial entry: this axis unscored here, not a break
      const ms = msOf(entry);
      if (prevMs !== null && ms !== null && ms - prevMs > 36 * 3600000) flush();
      run.push([x(i), yFor(axis, Math.max(0, Math.min(max, v)))]);
      if (ms !== null) prevMs = ms;
    });
    flush();
    entries.forEach((entry, i) => {
      const v = valueOf(entry, axis);
      if (v === null) return;
      const cy = yFor(axis, Math.max(0, Math.min(max, v)));
      svg += `<circle cx="${x(i).toFixed(1)}" cy="${cy.toFixed(1)}" r="3.5" class="dg-dot" hidden ` +
        `data-axis-series="${esc(axis.key)}" fill="${esc(axis.color || "currentColor")}"><title>${esc(axis.label)} ${esc(v)} · ${esc(entry?.date ?? "")}</title></circle>` +
        `<text x="${(x(i) + 6).toFixed(1)}" y="${(cy - 6).toFixed(1)}" class="dg-svg-value" data-axis-series="${esc(axis.key)}" fill="${esc(axis.color || "currentColor")}">${esc(v)}</text>` +
        `<text x="${x(i).toFixed(1)}" y="${cy.toFixed(1)}" ` +
        `class="dg-svg-label dg-marker" data-axis-series="${esc(axis.key)}" text-anchor="middle"><title>${esc(axis.label)} ${esc(v)} · ${esc(entry?.date ?? "")}</title>${esc(axis.glyph || "▸")}</text>`;
    });
  });
  const firstDate = entries[0]?.date ?? "", lastDate = entries[entries.length - 1]?.date ?? "";
  svg += `<text x="44" y="${height - 4}" class="dg-svg-label">${esc(firstDate)}</text>` +
    `<text x="${width - 12}" y="${height - 4}" class="dg-svg-label" text-anchor="end">${esc(lastDate)}</text></svg>`;
  const statLine = (label, fn) => {
    const half = (list) => list.map((axis) => {
      const vals = entries.map((e) => valueOf(e, axis)).filter((v) => v !== null);
      return vals.length ? `${axis.label} ${fn(vals)}` : "";
    }).filter(Boolean).join(" · ");
    const parts = [half(neg), half(pos)].filter(Boolean);
    return parts.length ? `${label} — ${parts.join(" / ")}` : "";
  };
  const avg = statLine("averages", (vals) => (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1));
  const high = statLine("highest", (vals) => String(Math.max(...vals)));
  const recentCount = Number.isFinite(settings.recent) ? Math.max(0, Math.floor(settings.recent)) : 5;
  const scoredStr = (entry) => axes.map((axis) => {
    const v = valueOf(entry, axis);
    return v === null ? "" : `${axis.glyph || "▸"} ${axis.label} ${v}`;
  }).filter(Boolean).join(" · ");
  const dayId = (entry) => `day-${entry?.date ?? ""}`;
  // all-null process-only records stay in the check-in count and
  // chart gaps, but never render as empty "no scores" day rows.
  const lastDays = entries.filter((e) => scoredStr(e)).slice(-recentCount);
  const dayCards = lastDays.map((entry) => {
    const pems = entry?.pems && typeof entry.pems === "object" ? entry.pems : {};
    // empty PEMS fields never render as label-only rows (oz 2026-12-29)
    const pemsRows = ["Physical", "Emotional", "Mental", "Spiritual"]
      .filter((k) => typeof pems[k] === "string" && pems[k].trim())
      .map((k) => `<div class="dg-field"><dt>${esc(k.toLowerCase())}</dt><dd>${esc(pems[k])}</dd></div>`).join("");
    const ctxLines = axes.map((axis) => entry?.context?.[axis.key]
      ? `<p class="dg-row-detail">${esc(axis.glyph || "▸")} ${esc(axis.label)}: ${esc(entry.context[axis.key])}</p>` : "").join("");
    const problems = asList(entry?.problems).map((pr) => {
      const text = typeof pr === "string" ? pr : (pr?.text || pr?.title || "");
      const status = typeof pr === "object" ? (pr?.status || "unknown") : "unknown";
      const extra = typeof pr === "object" ? [
        pr?.cause ? `cause: ${pr.cause}` : "", pr?.action ? `action: ${pr.action}` : "",
        pr?.note || "",
        ...asList(pr?.followups).map((f) => `${f?.time || ""} — ${f?.note || f?.tried || ""}`),
      ].filter(Boolean) : [];
      return `<li class="dg-row"><span class="dg-row-detail">${esc(text)}</span>` +
        `<span class="dg-status-pill" data-problem-status="${esc(status)}">${esc(status)}</span>` +
        extra.map((x) => `<span class="dg-row-detail">${esc(x)}</span>`).join("") + `</li>`;
    }).join("");
    return `<section class="dg-day-card collapsed" id="${esc(dayId(entry))}">` +
      `<button type="button" class="dg-day-head" data-day-toggle aria-expanded="false">` +
      `<span>${esc(entry?.date ?? "")}${entry?.time ? ` · ${esc(entry.time)}` : ""}</span>` +
      `<span class="dg-row-meta">${esc(scoredStr(entry) || "no scores")}</span><span aria-hidden="true">▾</span></button>` +
      `<div data-day-body hidden>` +
      (entry?.detail ? `<p class="dg-row-detail">note: ${esc(entry.detail)}</p>` : "") + ctxLines +
      (pemsRows ? `<dl class="dg-record dg-readout-fields">${pemsRows}</dl>` : "") +
      (entry?.process ? `<div class="dg-process"><p class="dg-kicker">process</p><p>${esc(entry.process)}</p></div>` : "") +
      (problems ? `<div class="dg-problems"><p class="dg-kicker">problems</p><ul class="dg-list">${problems}</ul></div>` : "") +
      `</div></section>`;
  }).join("");
  // week strip: last 7 calendar days ending at latest entry/range end
  const rangeEnd = entries[entries.length - 1]?.range?.end || entries[entries.length - 1]?.date || "";
  const endMs = Date.parse(rangeEnd + "T12:00:00Z");
  const weekStrip = Number.isFinite(endMs) ? `<div class="dg-week-strip" aria-label="last seven days">` +
    Array.from({ length: 7 }, (_, i) => {
      const d = new Date(endMs - (6 - i) * 86400000);
      const iso = d.toISOString().slice(0, 10);
      const entry = [...entries].reverse().find((e) => e?.date === iso && scoredStr(e));
      const dep = entry ? valueOf(entry, axes.find((a) => a.key === "depression") || axes[0]) : null;
      const label = entry ? (scoredStr(entry) || "no scores") : "no check-in";
      return `<a class="dg-week-day" href="#day-${iso}" data-week-day="${iso}">` +
        `<span>${esc(iso.slice(5))}</span><span class="dg-row-meta">${esc(label)}</span>` +
        (dep !== null && dep !== undefined ? `<span class="dg-dep-bar" style="width:${dep * 10}%"></span>` : "") + `</a>`;
    }).join("") + `</div>` : "";
  const openProblems = entries.flatMap((entry) => asList(entry?.problems)
    .filter((pr) => typeof pr === "object" && pr?.status === "open")
    .map((pr) => ({ date: entry.date, text: pr.text || pr.title || "" })));
  const stillOpen = openProblems.length
    ? `<div class="dg-still-open"><h3 class="dg-group-title">still open</h3><ul class="dg-list">` +
      openProblems.map((pr) => `<li class="dg-row"><a href="#day-${esc(pr.date)}" data-week-day="${esc(pr.date)}">${esc(pr.date)}</a>` +
        `<span class="dg-row-detail">— ${esc(pr.text)}</span></li>`).join("") + `</ul></div>` : "";
  const pemsKeys = ["Physical", "Emotional", "Mental", "Spiritual"];
  const hasPems = (e) => e?.pems && pemsKeys.some((k) =>
    typeof e.pems[k] === "string" && e.pems[k].trim());
  const latestPemsEntry = [...entries].reverse().find(hasPems);
  const latestPems = latestPemsEntry ? `<div class="dg-latest-readout"><h3 class="dg-group-title">latest — ${esc(latestPemsEntry.date ?? "")}</h3>` +
    `<dl class="dg-record dg-readout-fields">${pemsKeys
      .filter((k) => typeof latestPemsEntry.pems[k] === "string" && latestPemsEntry.pems[k].trim())
      .map((k) => `<div class="dg-field"><dt>${esc(k.toLowerCase())}</dt><dd>${esc(latestPemsEntry.pems[k])}</dd></div>`).join("")}</dl></div>` : "";
  return `<figure class="dg-multi-axis"><div class="dg-chip-row dg-readout">${chips}</div>` +
    `<p><button type="button" data-axis-all aria-pressed="true">all</button> ` +
    `<button type="button" data-markers-toggle aria-pressed="true">markers: emoji</button></p>${svg}` +
    (avg ? `<figcaption class="dg-row-meta">${esc(avg)}</figcaption>` : "") +
    (high ? `<figcaption class="dg-row-meta">${esc(high)}</figcaption>` : "") +
    `<figcaption class="dg-row-meta">${esc(statusLabel("reference",
      `${entries.length} check-ins · gaps are unscored, never zero · axes told apart by glyph, label, and dash`))}</figcaption>` +
    latestPems + weekStrip + stillOpen +
    (dayCards ? `<h3 class="dg-group-title">last few days</h3><div class="dg-day-cards">${dayCards}</div>` : "") +
    `</figure>`;
}

function crosswordUnit(data, settings = {}) {
  const grid = asList(data?.grid).map(String);
  const across = asList(data?.across).map(String);
  const down = asList(data?.down).map(String);
  if (!grid.length) return emptyHtml(settings, "no crossword today");
  const preview = Array.from({ length: 16 }, () => `<span class="dg-xw-cell"></span>`).join("");
  const inputs = Array.from({ length: 16 }, (_, i) =>
    `<input class="dg-xw-input" data-xw-i="${i}" maxlength="1" autocomplete="off" aria-label="row ${Math.floor(i / 4) + 1} column ${i % 4 + 1}">`).join("");
  return `<div class="dg-crossword" data-crossword data-solution="${esc(JSON.stringify(grid))}">` +
    `<div class="dg-xw-preview" aria-hidden="true">${preview}</div>` +
    `<p class="dg-row-meta">4 × 4 · a minute for you</p>` +
    `<p><button type="button" data-xw-open>play</button></p>` +
    `<div class="dg-xw-sheet" data-xw-sheet hidden>` +
    `<p class="dg-kicker">a small pause</p><h3>mini crossword</h3>` +
    `<p class="dg-row-meta">4 × 4 · a minute for you</p>` +
    `<div class="dg-xw-grid">${inputs}</div>` +
    `<div class="dg-xw-clues"><div><h4>across</h4>${across.map((c) => `<p>${esc(c)}</p>`).join("")}</div>` +
    `<div><h4>down</h4>${down.map((c) => `<p>${esc(c)}</p>`).join("")}</div></div>` +
    `<p><button type="button" class="primary" data-xw-check>check answers</button> ` +
    `<button type="button" data-xw-clear>clear puzzle</button> ` +
    `<button type="button" data-xw-close>close</button></p>` +
    `<p class="dg-row-meta" data-xw-msg role="status"></p></div></div>`;
}

function digestEdition(data, settings = {}) {
  const editions = asList(data?.editions).length ? asList(data.editions) : (data ? [data] : []);
  const archive = asList(data?.archive).length ? asList(data.archive) : asList(settings.archive);
  if (!editions.length) return emptyHtml(settings, "no digest edition");
  const renderEdition = (ed, idx) => {
    const stories = asList(ed.stories); const projects = asList(ed.projects);
    const storyLine = (st, i) => `<li class="dg-row"${i >= 5 ? " hidden data-expandable-row" : ""} ${searchAttrs(`${st.title} ${st.detail} ${st.source}`)}>` +
      `<span class="dg-row-meta">${esc(st.rank ?? i + 1)}.</span>` +
      (st.url ? `<a class="dg-row-title" href="${esc(st.url)}" target="_blank" rel="noopener">${esc(st.title)}</a>`
        : `<span class="dg-row-title">${esc(st.title)}</span>`) +
      `<span class="dg-status-pill" data-source="${esc(String(st.source || "").toLowerCase().includes("lob") ? "lob" : "hn")}">${esc(st.source || "digest")}</span>` +
      (st.meta ? `<span class="dg-row-meta">${esc(st.meta)}</span>` : "") +
      (st.detail ? `<span class="dg-row-detail">${esc(st.detail)}</span>` : "") +
      (st.keyDetail ? `<span class="dg-row-detail">key detail: ${esc(st.keyDetail)}</span>` : "") +
      (st.url ? `<a href="${esc(st.url)}" target="_blank" rel="noopener">read the article</a>` : "") +
      (st.discussionUrl ? `<a href="${esc(st.discussionUrl)}" target="_blank" rel="noopener">discussion</a>` : "") + `</li>`;
    const projLine = (pr, i) => `<li class="dg-row"${i >= 5 ? " hidden data-expandable-row" : ""}>` +
      (pr.url ? `<a class="dg-row-title" href="${esc(pr.url)}" target="_blank" rel="noopener">${esc(pr.title)}</a>`
        : `<span class="dg-row-title">${esc(pr.title)}</span>`) +
      (pr.detail ? `<span class="dg-row-detail">${esc(pr.detail)}</span>` : "") + `</li>`;
    return `<section data-digest-edition="${idx}"${idx === editions.length - 1 ? "" : " hidden"}>` +
      `<p class="dg-row-meta">${esc(ed.date || "")} · ${stories.length} stories · ${projects.length} projects</p>` +
      (ed.overview ? `<p>${esc(ed.overview)}</p>` : "") +
      (ed.notes ? `<p class="dg-banner dg-banner-attn">edition notes: ${esc(ed.notes)}</p>` : "") +
      `<ul class="dg-list">${stories.map(storyLine).join("")}</ul>` +
      (stories.length > 5 ? `<p><button type="button" data-expand-rows aria-expanded="false" data-more-label="▸ show ${stories.length - 5} more">▸ show ${stories.length - 5} more</button></p>` : "") +
      `<h3 class="dg-group-title">projects &amp; repos</h3>` +
      (projects.length ? `<ul class="dg-list">${projects.map(projLine).join("")}</ul>` : `<p class="dg-empty">no projects in this edition.</p>`) +
      (projects.length > 5 ? `<p><button type="button" data-expand-rows aria-expanded="false" data-more-label="▸ show ${projects.length - 5} more">▸ show ${projects.length - 5} more</button></p>` : "") +
      `</section>`;
  };
  const archiveChips = archive.map((a) => {
    const idx = editions.findIndex((ed) => ed.date === a.date);
    const label = a.label || [a.date, a.storyCount != null ? `${a.storyCount} stories` : "",
      a.projectCount != null ? `${a.projectCount} projects` : ""].filter(Boolean).join(" · ");
    return idx >= 0
      ? `<button type="button" class="dg-pill" data-digest-arch="${idx}" aria-pressed="${idx === editions.length - 1}">${esc(label)}</button>`
      : `<span class="dg-pill">${esc(label)}</span>`;
  }).join("");
  return `<div class="dg-digest-edition" data-digest>` +
    `<div class="dg-digest-nav row"><button type="button" data-digest-older ${editions.length < 2 ? "disabled" : ""}>← older</button>` +
    `<span data-digest-date>${esc(editions[editions.length - 1].date || "")}</span>` +
    `<button type="button" data-digest-newer disabled>newer →</button>` +
    `<span class="dg-row-meta" data-digest-count>edition ${editions.length} of ${editions.length}</span></div>` +
    editions.map(renderEdition).join("") +
    (archiveChips ? `<h3 class="dg-group-title">archive</h3><div class="dg-chip-row">${archiveChips}</div>` : "") +
    `</div>`;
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
    how: "records {title, detail?, source?, time?, status?, url?, rank?, meta?}; url makes the title a link; groupBySource:false flattens; no checkbox, by design",
    shadow: "tasks in digest clothing (that is task-list); ungrouped wall of lines from mixed sources",
    dataShape: "list-of-records",
    settings: {
      limit: commonSettings.limit,
      emptyText: commonSettings.emptyText,
      groupBySource: { type: "boolean", default: true, label: "group lines by source" },
      layout: { type: "string", default: "line", label: "row layout (line|repo)" },
    },
    render: digestList,
  },
  "grouped-list": {
    id: "grouped-list",
    purpose: "rows grouped under named headings with counts in the open; status and priority as glyph + text",
    when: "tracked things split by area or owner — one unit per attention split (needs you / still on the board), groups inside",
    how: "records {title, detail?, status?, priority?, date?, group, groupNote?}; limit is rows shown per group, remainder counted as +N more",
    shadow: "checkbox tasks (that is task-list); color-alone area tones; silently truncated groups",
    dataShape: "list-of-records",
    settings: {
      limit: { type: "number", default: 5, label: "rows shown per group" },
      variant: { type: "string", default: "cards", label: "cards | board" },
      emptyText: commonSettings.emptyText,
    },
    render: groupedList,
  },
  "work-list": {
    id: "work-list",
    purpose: "ongoing things with states: title, where it stands, glyph+text status/priority, tag, date, stall note",
    when: "projects in motion and other work whose state matters more than checking it off",
    how: "records {title, detail?, status?, priority?, tag?/area?, date?, note?/stall?}; noteLabel renames the note line; remainder counted",
    shadow: "catalog browsing (that is catalog-reader); stall hidden in prose; color-alone state",
    dataShape: "list-of-records",
    settings: {
      limit: { type: "number", default: 20, label: "max rows" },
      emptyText: commonSettings.emptyText,
      noteLabel: { type: "string", default: "", label: "note line label" },
    },
    render: workList,
  },
  "upcoming": {
    id: "upcoming",
    purpose: "timestamped rows in time order, with optional place, legs, and fallback — things about to happen",
    when: "agenda, trips with there/back legs, anything where when and how-to-get-there are the point",
    how: "records {title, when?/date+time/start+end, detail?, place?, legs?: [{label, text, status?}], fallback?}; unverified legs say so in words",
    shadow: "calendar grid cosplay; unverified times shown as fact; legs flattened into prose",
    dataShape: "list-of-records",
    settings: {
      limit: { type: "number", default: 20, label: "max rows" },
      emptyText: commonSettings.emptyText,
    },
    render: upcomingList,
  },
  "chip-row": {
    id: "chip-row",
    purpose: "a wrapping row of small labelled chips with the remainder counted",
    when: "at-a-glance facts, archive counts, short label sets that are read, not worked",
    how: "records are strings or {label}; limit chips shown, rest as + N more; every chip is glyph + text",
    shadow: "filter pills that filter nothing (shell chrome owns counts); color-alone chips",
    dataShape: "list-of-records",
    settings: {
      limit: { type: "number", default: 8, label: "chips shown" },
      emptyText: commonSettings.emptyText,
    },
    render: chipRow,
  },
  "counter-hero": {
    id: "counter-hero",
    purpose: "one headline counter with its label, optional secondary counter, and detail line",
    when: "a streak or running total that anchors the page; the producer computes the value from its own start point",
    how: "record {value, label?, secondary?/secondaryValue+secondaryLabel?, detail?, status?}; missing value renders ◆ no data",
    shadow: "bare number without a name; fake zero for missing data; tenant-specific wording baked into the global unit",
    dataShape: "record",
    settings: {
      label: { type: "string", default: "", label: "counter label" },
      secondaryLabel: { type: "string", default: "", label: "secondary counter label" },
    },
    render: counterHero,
  },
  "multi-axis-series": {
    id: "multi-axis-series",
    purpose: "repeated check-ins scoring several declared axes on one scale; paired polarities split around one axis line",
    when: "multi-dimension tracking over time where axes are tenant taxonomy declared in settings, not code",
    how: "records {date, time?, values: {axisKey: number|null}, detail?}; settings.axes [{key, label, glyph, polarity}], max, limit entries, recent rows; null is a gap, never zero",
    shadow: "color-alone series; null plotted as zero; axis taxonomy hardcoded for one tenant",
    dataShape: "list-of-records",
    settings: {
      axes: { type: "array", default: [], label: "axes [{key,label,glyph,polarity}]" },
      max: { type: "number", default: 10, label: "scale maximum" },
      limit: { type: "number", default: 30, label: "check-ins charted" },
      recent: { type: "number", default: 5, label: "recent check-ins listed" },
      emptyText: commonSettings.emptyText,
    },
    render: multiAxisSeries,
  },
  "crossword": {
    id: "crossword",
    purpose: "interactive 4x4 mini crossword: preview, play sheet, check/clear, local progress",
    when: "a small pause unit with a daily puzzle",
    how: "record {grid: string[4] solution rows, across: string[], down: string[]}; letters persist client-side",
    shadow: "solution printed as text; static record card",
    dataShape: "record",
    settings: { emptyText: commonSettings.emptyText },
    render: crosswordUnit,
  },
  "digest-edition": {
    id: "digest-edition",
    purpose: "digest edition with older/newer navigation, stories, projects, archive chips",
    when: "daily digest with previous edition retained",
    how: "record {editions: [{date,overview,notes,stories,projects}]}; settings.archive chips",
    shadow: "archive counts with no navigation; stories grouped away from rank order",
    dataShape: "record",
    settings: { archive: { type: "array", default: [], label: "archive entries" },
      emptyText: commonSettings.emptyText },
    render: digestEdition,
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
