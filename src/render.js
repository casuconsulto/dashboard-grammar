// dashboard grammar v1, slice b: renderer.
//
// renderDashboard(doc, dataByBinding, overlay?) -> html fragment.
//
// - doc is validated against global registry + tenant overlay first;
//   unknown components and overlay shadow attempts fail loud.
// - dataByBinding maps each unit's binding string to data in the
//   component's declared shape. a missing binding renders a
//   glyph+text "no data" unit instead of throwing the page away;
//   data in the wrong shape fails loud (that is a producer bug).
// - shell chrome: banner with counts derived from the data (items,
//   needs-attention), pane pills/tab bar, search input. rows carry
//   data-search attrs so a host search can filter without knowing
//   component internals.
// - status is glyph + text everywhere, never color alone.
// - mobile-first: fragment css is scoped under .dg, fluid widths,
//   wrapping tab bars, svg scales — no horizontal overflow at 390px.
// - all data, titles, labels, and bindings are escaped.
//
// server-slice api (exact export name): renderDashboard.
// host page responsibilities: tab switching + search filtering
// behavior (data attributes below are the contract), page shell,
// and any client enhancement (catalog open/back, task checkboxes).

import { esc, validateGrammarDoc, GrammarError } from "./grammar.js";
import { globalRegistry, mergeOverlay, statusLabel, statusText } from "./registry.js";

const ATTENTION = new Set(["blocked", "failed", "error", "down", "overdue", "warn", "warning", "stale", "needs_you", "stalled"]);

function checkDataShape(unit, entry, data) {
  const shape = entry.dataShape;
  const bad = (got) => {
    throw new GrammarError(
      `unit "${unit.id}" (binding "${unit.binding}"): component "${unit.component}" consumes ${shape}, got ${got} — ` +
      `fix the producer for "${unit.binding}" to emit ${shape} data`);
  };
  if (shape === "list-of-records" || shape === "series") {
    if (!Array.isArray(data)) bad(data === null ? "null" : typeof data);
  } else if (shape === "count") {
    const ok = typeof data === "number" ||
      (data !== null && typeof data === "object" && !Array.isArray(data) && "value" in data);
    if (!ok) bad(Array.isArray(data) ? "array" : typeof data);
  } else if (shape === "record") {
    if (data === null || typeof data !== "object" || Array.isArray(data))
      bad(Array.isArray(data) ? "array" : typeof data);
  }
}

/** counts derived from data for the shell banner: total items across
 * list/series/count bindings, how many records need attention, and
 * per-status counts for the shell pills (glyph + label + count).
 * banner/pills are shell chrome derived from unit data, not units. */
function deriveCounts(doc, registryMap, dataByBinding) {
  let items = 0, attention = 0, missing = 0;
  const byStatus = new Map();
  const noteStatus = (status) => {
    const word = String(status ?? "").trim().toLowerCase();
    if (word) byStatus.set(word, (byStatus.get(word) ?? 0) + 1);
  };
  for (const pane of doc.panes) {
    for (const unit of pane.units) {
      const entry = registryMap[unit.component];
      const data = dataByBinding[unit.binding];
      if (data === undefined) { missing++; continue; }
      if (entry.dataShape === "list-of-records" && Array.isArray(data)) {
        items += data.length;
        for (const r of data) {
          noteStatus(r?.status);
          if (ATTENTION.has(String(r?.status ?? "").toLowerCase())) attention++;
        }
      } else if (entry.dataShape === "series" && Array.isArray(data)) {
        items += data.length;
      } else if (entry.dataShape === "count") {
        const value = typeof data === "number" ? data : data?.value;
        if (Number.isFinite(value)) items += value;
        const status = typeof data === "object" ? data?.status : undefined;
        if (ATTENTION.has(String(status ?? "").toLowerCase())) attention++;
      } else if (entry.dataShape === "record") {
        items += 1;
        if (ATTENTION.has(String(data?.status ?? "").toLowerCase())) attention++;
      }
    }
  }
  const statusPills = [...byStatus.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6);
  return { items, attention, missing, statusPills };
}

function renderUnit(unit, registryMap, dataByBinding) {
  const entry = registryMap[unit.component];
  const title = unit.title || unit.settings?.label || unit.component.replaceAll("-", " ");
  const data = dataByBinding[unit.binding];
  let body;
  if (data === undefined) {
    body = `<p class="dg-empty">${esc(statusLabel("warn", `no data for binding ${unit.binding}`))}</p>`;
  } else {
    checkDataShape(unit, entry, data);
    body = entry.render(data, unit.settings ?? {});
  }
  return `<section class="dg-unit" data-unit="${esc(unit.id)}" data-component="${esc(unit.component)}" ` +
    `data-binding="${esc(unit.binding)}" aria-label="${esc(title)}">` +
    `<h2 class="dg-unit-title">${esc(title)}</h2>${body}` +
    `<p class="dg-no-results" data-no-results hidden>${esc(statusLabel("bad", "no results for current search"))}</p></section>`;
}

const CSS = `
.dg{box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;font:inherit}
.dg *{box-sizing:border-box;max-width:100%}
.dg-banner{display:flex;flex-wrap:wrap;gap:.4rem .8rem;align-items:baseline;padding:.6rem 0}
.dg-banner-title{font-size:1.25rem;margin:0}
.dg-pill{border:1px solid currentColor;border-radius:999px;padding:.05rem .55rem;white-space:nowrap}
.dg-search{width:100%;padding:.55rem .7rem;margin:.4rem 0 .8rem}
.dg-tabbar{display:flex;flex-wrap:wrap;gap:.35rem;margin:.5rem 0}
.dg-tabbar button{padding:.45rem .8rem;cursor:pointer}
.dg-tabbar button[aria-selected="true"]{font-weight:700;text-decoration:underline}
.dg-unit{padding:.7rem 0;border-top:1px solid currentColor}
.dg-unit-title{font-size:1rem;margin:0 0 .5rem}
.dg-list{list-style:none;margin:0;padding:0}
.dg-row{display:flex;flex-wrap:wrap;gap:.2rem .6rem;align-items:baseline;padding:.45rem 0;border-bottom:1px dotted currentColor}
.dg-row-title{font-weight:600}
.dg-row-detail{flex:1 1 12rem;min-width:0}
.dg-row-meta{opacity:.75;font-size:.85em}
.dg-task{display:inline-flex;gap:.45rem;align-items:baseline;cursor:pointer}
.dg-catalog{display:flex;flex-direction:column}
.dg-catalog-row{display:flex;flex-wrap:wrap;gap:.2rem .6rem;text-align:left;padding:.55rem 0;background:none;border:0;border-bottom:1px dotted currentColor;cursor:pointer;font:inherit;color:inherit}
.dg-count{display:flex;flex-wrap:wrap;gap:.2rem .7rem;align-items:baseline}
.dg-count-value{font-size:1.8rem;font-weight:700}
.dg-series{margin:0}
.dg-series svg{display:block;height:auto}
.dg-svg-label,.dg-svg-value{font-size:12px;fill:currentColor}
.dg-record{margin:0}
.dg-field{display:flex;flex-wrap:wrap;gap:.2rem .7rem;padding:.3rem 0;border-bottom:1px dotted currentColor}
.dg-field dt{font-weight:600;min-width:7rem}
.dg-field dd{margin:0;flex:1 1 10rem;min-width:0}
.dg-group-title{font-size:.95rem;margin:.7rem 0 .2rem}
.dg-empty{opacity:.8}
.dg-chip-row{display:flex;flex-wrap:wrap;gap:.35rem;margin:.3rem 0}
.dg-hero{display:flex;flex-wrap:wrap;gap:.2rem .8rem;align-items:baseline}
.dg-hero-value{font-size:2.6rem;font-weight:700;line-height:1}
.dg-hero-label{font-size:1.05rem;font-weight:600}
.dg-hero-secondary{border:1px solid currentColor;border-radius:999px;padding:.05rem .55rem;white-space:nowrap}
.dg-multi-axis{margin:0}
.dg-multi-axis svg{display:block;height:auto}
`.trim();

/** render a validated grammar doc to an html fragment.
 * overlay: tenant component map (merged, shadow refused) or omitted. */
export function renderDashboard(doc, dataByBinding = {}, overlay) {
  const registryMap = mergeOverlay(globalRegistry, overlay);
  validateGrammarDoc(doc, registryMap);
  const shell = doc.shell ?? {};
  const counts = deriveCounts(doc, registryMap, dataByBinding);

  const banner = shell.banner === false ? "" :
    `<header class="dg-banner"><h1 class="dg-banner-title">${esc(doc.title)}</h1>` +
    `<span class="dg-pill">${esc(statusLabel("info", `${counts.items} items`))}</span>` +
    (counts.attention
      ? `<span class="dg-pill">${esc(statusLabel("warn", `${counts.attention} need attention`))}</span>`
      : `<span class="dg-pill">${esc(statusLabel("ok", "nothing blocked"))}</span>`) +
    (counts.missing
      ? `<span class="dg-pill">${esc(statusLabel("warn", `${counts.missing} bindings without data`))}</span>`
      : "") +
    counts.statusPills.map(([status, n]) =>
      `<span class="dg-pill" data-status-pill="${esc(status)}">${esc(statusText(status))} (${n})</span>`).join("") +
    `</header>`;

  const search = shell.search === false ? "" :
    `<input class="dg-search" type="search" data-search-input placeholder="search" aria-label="search dashboard">`;

  const tabbar = doc.panes.length > 1
    ? `<div class="dg-tabbar" role="tablist" aria-label="dashboard panes">` +
      doc.panes.map((pane, i) => {
        const unitCount = pane.units.length;
        return `<button type="button" role="tab" data-pane-tab="${esc(pane.id)}" aria-selected="${i === 0}">` +
          `${esc(pane.label)} (${unitCount})</button>`;
      }).join("") + `</div>`
    : "";

  const panes = doc.panes.map((pane, i) =>
    `<div class="dg-pane" data-pane="${esc(pane.id)}" role="tabpanel" aria-label="${esc(pane.label)}"${i === 0 ? "" : " hidden"}>` +
    (pane.units.length
      ? pane.units.map((unit) => renderUnit(unit, registryMap, dataByBinding)).join("")
      : `<p class="dg-empty">${esc(statusLabel("reference", "no units yet — add one from the builder"))}</p>`) +
    `</div>`).join("");

  return `<div class="dg" data-dashboard="${esc(doc.name)}"><style>${CSS}</style>` +
    `${banner}${search}${tabbar}${panes}</div>`;
}
