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
// - shell chrome: banner (attn/calm) with counts derived from the
//   data (items, needs-attention), status filter pills, pane
//   tab bar, toggle search. rows carry data-search attrs so a host
//   search can filter without knowing component internals.
// - visual style is grammar: shell.theme (built-in name or theme
//   definition, src/theme.js) scopes the fragment root
//   .dg-theme-<name>, emits the theme's token vars + component
//   bindings + structure css, and lays units out main/rail/wide
//   when the definition declares layout columns. default structure
//   is the neutral look; hub structure is the host site language.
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
import { resolveTheme, themeFragmentCss } from "./theme.js";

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

// icon-square glyph per component (decorative; title text carries
// the meaning) and tone cycle for the square ground.
const UNIT_GLYPHS = {
  "task-list": "✓", "catalog-reader": "▦", "count-card": "#",
  "series-chart": "∿", "record-card": "▣", "unit-tabs": "▥",
  "digest-list": "▸", "grouped-list": "▦", "work-list": "▤",
  "upcoming": "◷", "chip-row": "✦", "counter-hero": "♥",
  "multi-axis-series": "♥",
};
const UNIT_TONES = ["tone-blue", "tone-green", "tone-peach", "tone-purple"];

function renderUnit(unit, registryMap, dataByBinding, index = 0) {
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
  const delegate = entry.delegate || unit.component;
  const glyph = UNIT_GLYPHS[delegate] || UNIT_GLYPHS[unit.component] || "▸";
  const count = Array.isArray(data) ? data.length : null;
  const countLabel = count === null ? "" :
    unit.component.includes("multi-axis") || delegate === "multi-axis-series"
      ? `${count} check-ins`
      : `${count} ${count === 1 ? "item" : "items"}`;
  return `<section class="dg-unit" data-unit="${esc(unit.id)}" data-component="${esc(unit.component)}" ` +
    `data-binding="${esc(unit.binding)}" aria-label="${esc(title)}">` +
    `<div class="dg-unit-head"><span class="dg-isq ${UNIT_TONES[index % UNIT_TONES.length]}" aria-hidden="true">${esc(glyph)}</span>` +
    `<h2 class="dg-unit-title">${esc(title)}</h2>` +
    (countLabel ? `<span class="dg-unit-count">${esc(countLabel)}</span>` : "") +
    `<button type="button" class="dg-collapse" data-collapse-unit aria-expanded="true" aria-label="collapse ${esc(title)}">▾</button>` +
    `</div><div data-unit-body>${body}</div>` +
    `<p class="dg-no-results" data-no-results hidden>${esc(statusLabel("bad", "no results for current search"))}</p></section>`;
}

// base fragment css, token-driven: every surface reads --dg-* vars
// the theme layer emits on the root, with the neutral default look
// as fallback. hub structure overrides live in src/theme.js.
const CSS = `
.dg{box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;font:inherit;color:var(--dg-ink,inherit)}
.dg *{box-sizing:border-box;max-width:100%}
.dg-banner{display:flex;flex-wrap:wrap;gap:.4rem .8rem;align-items:center;padding:.6rem 0}
.dg-banner-title{font-size:1.25rem;margin:0}
.dg-pill{border:1px solid var(--dg-btn-line,currentColor);border-radius:var(--dg-radius-pill,999px);padding:.05rem .55rem;white-space:nowrap;background:transparent;color:inherit;font:inherit}
button.dg-pill{cursor:pointer}
button.dg-pill[aria-pressed="true"]{background:var(--dg-ink,#f2f2f2);color:var(--dg-paper,#111);font-weight:700}
.dg-filters{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin:.4rem 0}.dg-pills{display:flex;gap:.4rem;flex-wrap:wrap}.dg-searchrow{display:flex;gap:.5rem;align-items:stretch;margin:.4rem 0 .8rem}
.dg-search{flex:1 1 auto;min-width:0;padding:.55rem .7rem;border:1px solid var(--dg-btn-line,currentColor);border-radius:var(--dg-radius-control,8px);background:var(--dg-card,transparent);color:inherit;font:inherit}
.dg-search-toggle{flex:none;width:2.75rem;min-height:2.25rem;margin-left:auto;border:1px solid var(--dg-btn-line,currentColor);border-radius:var(--dg-radius-control,8px);background:var(--dg-card,transparent);color:inherit;cursor:pointer}
.dg-tabbar{display:flex;flex-wrap:wrap;gap:.35rem;margin:.5rem 0}
.dg-tabbar button{padding:.45rem .8rem;cursor:pointer}
.dg-tabbar button[aria-selected="true"]{font-weight:700;text-decoration:underline}
.dg-unit{padding:.7rem 0;border-top:1px solid var(--dg-line,currentColor)}
.dg-unit-head{display:flex;align-items:center;gap:.6rem;margin:0 0 .5rem}
.dg-isq{width:1.9rem;height:1.9rem;border-radius:.5rem;display:flex;align-items:center;justify-content:center;flex:none;border:1px solid var(--dg-line,currentColor);color:var(--dg-blue,inherit)}
.dg-unit-title{font-size:1rem;margin:0}
.dg-unit-count{margin-left:auto;font-size:.8rem;opacity:.75;white-space:nowrap}
.dg-list{list-style:none;margin:0;padding:0}
.dg-row{display:flex;flex-wrap:wrap;gap:.2rem .6rem;align-items:baseline;padding:.45rem 0;border-bottom:1px dotted var(--dg-line,currentColor)}
.dg-row-title{font-weight:600}
.dg-row-detail{flex:1 1 12rem;min-width:0}
.dg-row-meta{opacity:.75;font-size:.85em}
.dg-task{display:inline-flex;gap:.45rem;align-items:baseline;cursor:pointer}
.dg-catalog{display:flex;flex-direction:column}
.dg-catalog-row{display:flex;flex-wrap:wrap;gap:.2rem .6rem;text-align:left;padding:.55rem 0;background:none;border:0;border-bottom:1px dotted var(--dg-line,currentColor);cursor:pointer;font:inherit;color:inherit}
.dg-count{display:flex;flex-wrap:wrap;gap:.2rem .7rem;align-items:baseline}
.dg-count-value{font-size:1.8rem;font-weight:700}
.dg-series{margin:0}
.dg-series svg{display:block;height:auto}
.dg-svg-label,.dg-svg-value{font-size:12px;fill:currentColor}
.dg-record{margin:0}
.dg-field{display:flex;flex-wrap:wrap;gap:.2rem .7rem;padding:.3rem 0;border-bottom:1px dotted var(--dg-line,currentColor)}
.dg-field dt{font-weight:600;min-width:7rem}
.dg-field dd{margin:0;flex:1 1 10rem;min-width:0}
.dg-group-title{font-size:.95rem;margin:.7rem 0 .2rem}
.dg-empty{opacity:.8}
.dg-chip-row{display:flex;flex-wrap:wrap;gap:.35rem;margin:.3rem 0}
.dg-hero{display:flex;flex-wrap:wrap;gap:.2rem .8rem;align-items:baseline}
.dg-hero-value{font-size:2.6rem;font-weight:700;line-height:1}
.dg-hero-label{font-size:1.05rem;font-weight:600}
.dg-hero-secondary{border:1px solid var(--dg-btn-line,currentColor);border-radius:var(--dg-radius-pill,999px);padding:.05rem .55rem;white-space:nowrap}
.dg-readout-cell{display:inline-flex;gap:.45rem;align-items:baseline}
.dg-readout-value{font-size:1.15rem}
.dg-multi-axis{margin:0}
.dg-multi-axis svg{display:block;height:auto}
.dg-entry-open{background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left;text-decoration:underline;text-underline-offset:3px}
.dg-entry-overlay{position:fixed;inset:0;background:rgba(5,5,5,.72);display:none;align-items:flex-end;justify-content:center;z-index:60}
.dg-entry-overlay.open{display:flex}
.dg-entry-sheet{background:var(--dg-card,#111);color:var(--dg-ink,inherit);width:100%;max-width:560px;max-height:88vh;overflow:auto;border:2px solid var(--dg-btn-line,currentColor);padding:22px}
@media(min-width:700px){.dg-entry-overlay{align-items:center;padding:20px}}
.dg-entry-sheet textarea{width:100%;min-height:76px}
.dg-entry-sheet .dg-sheet-meta{display:flex;gap:.5rem;flex-wrap:wrap;margin:.6rem 0}
`.trim();

/** lay a pane's units out per the theme definition: main column,
 * rail column, and wide band below, when layout declares them;
 * plain stacked otherwise. unit order inside each column is doc
 * order; content and counts do not change with layout. */
function renderPaneUnits(pane, registryMap, dataByBinding, definition, bannerHtml = "") {
  if (!pane.units.length)
    return `<p class="dg-empty">${esc(statusLabel("reference", "no units yet — add one from the builder"))}</p>`;
  const rendered = new Map(pane.units.map((unit, i) =>
    [unit.id, renderUnit(unit, registryMap, dataByBinding, i)]));
  const railIds = (definition.layout?.railUnits || []).filter((id) => rendered.has(id));
  const wideIds = (definition.layout?.wideUnits || []).filter((id) => rendered.has(id));
  if (!railIds.length && !wideIds.length) {
    const bannerAfter = new Set(definition.layout?.bannerAfterUnits || []);
    let out = ""; let placed = false;
    for (const u of pane.units) {
      out += rendered.get(u.id);
      if (bannerHtml && bannerAfter.has(u.id) &&
          u.id === [...bannerAfter].filter((x) => rendered.has(x)).at(-1)) { out += bannerHtml; placed = true; }
    }
    return `<div class="dg-pane-plain">${bannerHtml && !placed ? bannerHtml + out : out}</div>`;
  }
  const placed = new Set([...railIds, ...wideIds]);
  const mainIds = pane.units.map((u) => u.id).filter((id) => !placed.has(id));
  const bannerAfter = new Set(definition.layout?.bannerAfterUnits || []);
  const column = (ids) => {
    let out = ""; let bannerPlaced = false;
    for (const id of ids) {
      out += rendered.get(id);
      if (bannerHtml && bannerAfter.has(id) && id === [...bannerAfter].filter((x) => ids.includes(x)).at(-1)) {
        out += bannerHtml; bannerPlaced = true;
      }
    }
    if (bannerHtml && !bannerPlaced && ids === mainIds) out = bannerHtml + out;
    return out;
  };
  return `<div class="dg-layout"><div class="dg-main-col">${column(mainIds)}</div>` +
    (railIds.length ? `<aside class="dg-rail" aria-label="rail">${column(railIds)}</aside>` : "") +
    `</div>` +
    (wideIds.length ? `<div class="dg-wide">${column(wideIds)}</div>` : "");
}

/** render a validated grammar doc to an html fragment.
 * overlay: tenant component map (merged, shadow refused) or omitted.
 * the fragment root carries .dg-theme-<name> and the theme css;
 * page chrome (topbar, pet, selector) is the host page's job. */
export function renderDashboard(doc, dataByBinding = {}, overlay) {
  const registryMap = mergeOverlay(globalRegistry, overlay);
  validateGrammarDoc(doc, registryMap);
  const shell = doc.shell ?? {};
  const { definition, warnings } = resolveTheme(shell.theme);
  const counts = deriveCounts(doc, registryMap, dataByBinding);

  const needs = Array.isArray(dataByBinding["groups:needs-you"]) ? dataByBinding["groups:needs-you"] : [];
  const board = Array.isArray(dataByBinding["groups:still-on-board"]) ? dataByBinding["groups:still-on-board"] : [];
  const hub = definition.structure === "hub";
  const pillDefs = [["", "all"], ["needs_you", "needs you"], ["working", "in progress"],
    ["watching", "watching"], ["waiting", "waiting"]];
  const pillCounts = new Map(pillDefs.map(([k]) => [k, 0]));
  for (const r of [...needs, ...board]) {
    pillCounts.set("", pillCounts.get("") + 1);
    if (pillCounts.has(r?.status)) pillCounts.set(r.status, pillCounts.get(r.status) + 1);
  }
  const bannerInner = hub
    ? (needs.length
      ? `<div><h2 class="dg-banner-heading">${needs.length === 1 ? "one thing needs your attention" : `${needs.length} things need your attention`}</h2>` +
        `<p>${esc(needs.slice(0, 2).map((r) => r.title).join(" · "))}${needs.length > 2 ? ` · +${needs.length - 2} more` : ""}</p></div>` +
        `<button type="button" class="dg-pill primary" data-status-filter="needs_you" aria-pressed="false">review ${needs.length} →</button>`
      : `<div><h2 class="dg-banner-heading">a little room to breathe</h2><p>no items need your input in this snapshot.</p></div>`)
    : `<h1 class="dg-banner-title">${esc(doc.title)}</h1>` +
      `<span class="dg-pill">${esc(statusLabel("info", `${counts.items} items`))}</span>` +
      (counts.attention
        ? `<span class="dg-pill">${esc(statusLabel("warn", `${counts.attention} need attention`))}</span>`
        : `<span class="dg-pill">${esc(statusLabel("ok", "nothing blocked"))}</span>`) +
      (counts.missing ? `<span class="dg-pill">${esc(statusLabel("warn", `${counts.missing} bindings without data`))}</span>` : "");
  const banner = shell.banner === false ? "" :
    (hub ? `<h2 class="dg-section-heading">here's what i'm doing</h2>` +
      `<p class="dg-row-meta">${needs.length + board.length} things i'm keeping track of for you.</p>` : "") +
    `<header class="dg-banner ${needs.length || counts.attention ? "dg-banner-attn" : "dg-banner-calm"}">${bannerInner}</header>` +
    `<div class="dg-filters"><div class="dg-pills" role="group" aria-label="filter by status">` +
    pillDefs.filter(([k]) => k === "" || pillCounts.get(k) > 0).map(([k, label]) =>
      `<button type="button" class="dg-pill" data-status-pill="${esc(k)}" data-status-filter="${esc(k)}" aria-pressed="${k === ""}">${esc(label)} (${pillCounts.get(k)})</button>`).join("") +
    `</div>` +
    (shell.search === false ? "" :
      `<button type="button" class="dg-search-toggle" data-search-toggle aria-expanded="false" aria-label="search">⌕</button>`) +
    `</div>`;
  const search = shell.search === false ? "" :
    `<div class="dg-searchrow" data-search-row hidden>` +
    `<input class="dg-search" type="search" data-search-input placeholder="find something i'm tracking…" aria-label="find something i'm tracking">` +
    `</div><div class="dg-empty-state" data-empty-state hidden><h3>a little space for what's next.</h3>` +
    `<p>nothing matches this view right now.</p><button type="button" data-clear-filter>choose something to track</button></div>`;
  const bannerBlock = banner + search;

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
    renderPaneUnits(pane, registryMap, dataByBinding, definition, i === 0 ? bannerBlock : "") +
    `</div>`).join("");

  const scope = `.dg-theme-${definition.name}`;
  const warningComments = warnings
    .map((w) => `<!-- theme warning: ${esc(w)} -->`).join("");
  return `<div class="dg dg-theme-${esc(definition.name)} dg-structure-${esc(definition.structure)}" ` +
    `data-dashboard="${esc(doc.name)}" data-theme-name="${esc(definition.name)}">` +
    `<style>${CSS}\n${themeFragmentCss(definition, scope)}</style>` +
    `${warningComments}${tabbar}${panes}</div>`;
}
