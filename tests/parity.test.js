// dashboard grammar v1, slice a: oz dash parity tests. run: bun test
// parity = same information sections rendered through the grammar,
// synthetic data only. no real tenant values anywhere in this file.
import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import {
  validateGrammarDoc, instantiateTemplate, exportDoc, importDoc,
  addUnit, reorderUnit, setBinding,
} from "../src/grammar.js";
import { globalRegistry, mergeOverlay, renderComponent } from "../src/registry.js";
import { renderDashboard } from "../src/render.js";
import { ozOverlay, ozParityDoc, ozParityData, PARITY_BINDINGS, seedDemo } from "../demo/seed.js";
import { Store } from "../src/store.js";

const unitsOf = (doc) => doc.panes.flatMap((p) => p.units);
const loadTemplate = (name) =>
  JSON.parse(readFileSync(new URL(`../templates/${name}.json`, import.meta.url), "utf8"));

describe("parity doc construction", () => {
  test("built through builder ops, validates only with the tenant overlay", () => {
    const doc = ozParityDoc();
    expect(() => validateGrammarDoc(doc, { registry: globalRegistry, overlay: ozOverlay })).not.toThrow();
    // overlay components are per-instance: without the overlay the
    // same doc fails loud instead of rendering with holes.
    expect(() => validateGrammarDoc(doc, globalRegistry)).toThrow(/unknown component "oz:counter-hero"/);
    expect(() => renderDashboard(doc, ozParityData())).toThrow(/unknown component "oz:counter-hero"/);
  });

  test("every host section is a unit, in section order, with a declared binding", () => {
    const doc = ozParityDoc();
    expect(unitsOf(doc).map((u) => u.id)).toEqual([
      "streak-hero", "checkins", "needs-you", "still-on-board", "at-a-glance",
      "for-you", "coming-up", "shared", "travel", "projects", "repos",
      "digest", "dailies",
    ]);
    // declared bindings cover the doc exactly — no undocumented source,
    // no documented source the doc does not use.
    expect(unitsOf(doc).map((u) => u.binding).sort())
      .toEqual(Object.keys(PARITY_BINDINGS).sort());
    for (const unit of unitsOf(doc)) {
      const declared = PARITY_BINDINGS[unit.binding];
      const entry = mergeOverlay(globalRegistry, ozOverlay)[unit.component];
      expect(entry.dataShape).toBe(declared.shape);
      expect(declared.source.length).toBeGreaterThan(10);
    }
  });

  test("bespoke sections are overlay, clean sections are global registry units", () => {
    const byId = Object.fromEntries(unitsOf(ozParityDoc()).map((u) => [u.id, u.component]));
    expect(byId["streak-hero"]).toBe("oz:counter-hero");
    expect(byId["checkins"]).toBe("oz:multi-axis-series");
    for (const id of ["needs-you", "still-on-board", "at-a-glance", "for-you",
      "coming-up", "shared", "travel", "projects", "repos",
      "digest"])
      expect(globalRegistry[byId[id]]).toBeDefined();
    // generalized forms exist globally for any tenant; overlay cannot shadow them.
    expect(globalRegistry["counter-hero"]).toBeDefined();
    expect(globalRegistry["multi-axis-series"]).toBeDefined();
    expect(() => mergeOverlay(globalRegistry, { "counter-hero": ozOverlay["oz:counter-hero"] }))
      .toThrow(/shadows the global component/);
  });

  test("doc edits through builder ops stay valid; export/import roundtrips with overlay", () => {
    let doc = ozParityDoc();
    doc = addUnit(doc, "today", { id: "extra-count", component: "count-card", binding: "counts:extra", title: "extra" });
    doc = reorderUnit(doc, "extra-count", 0);
    doc = setBinding(doc, "extra-count", "counts:open");
    expect(() => validateGrammarDoc(doc, { registry: globalRegistry, overlay: ozOverlay })).not.toThrow();
    const json = exportDoc(ozParityDoc(), { registry: globalRegistry, overlay: ozOverlay });
    expect(importDoc(json, { registry: globalRegistry, overlay: ozOverlay })).toEqual(ozParityDoc());
  });
});

describe("parity rendering on synthetic data", () => {
  const html = renderDashboard(ozParityDoc(), ozParityData(), ozOverlay);

  test("shell chrome: banner counts + status pills, search, glyph+text everywhere", () => {
    expect(html).toContain("items");
    expect(html).toContain("need attention");
    expect(html).toContain('data-status-pill="needs_you"');
    expect(html).toContain("needs you (2)");
    expect(html).toContain("all (");
    expect(html).toContain("data-search-input");
    expect(html).toContain("data-search-item");
  });

  test("every section renders its synthetic content", () => {
    for (const marker of [
      "42", "days on streak", "second streak day 17",          // counter hero
      "axis a 1 / 10", "averages", "highest", "3 check-ins",   // multi-axis
      "example decision waiting", "systems", "synthetic group note",
      "example build in progress", "example thing being watched",
      "synthetic glance fact one",                             // basics chips
      "example rail module", "example appointment",            // rail
      "example shared space", "example trip", "synthetic fallback plan",
      "example project alpha", "stalled: waiting on a synthetic input",
      "example-repo", "abc1234 synthetic commit",
      "synthetic edition overview", "example story one",
      "example digest project", "2027-01-02 · 2 stories · 1 project",
    ]) expect(html).toContain(marker);
    // status + priority are glyph + text, never color alone.
    expect(html).toContain("◆ needs you");
    expect(html).toContain("▲ high priority");
    expect(html).toContain("◆ back"); expect(html).toContain("bus time couldn"); // warn glyph + words, not color
  });

  test("no private taxonomy or values leak into the parity surface", () => {
    const surface = (html + JSON.stringify(ozParityDoc()) +
      readFileSync(new URL("../demo/seed.js", import.meta.url), "utf8")).toLowerCase();
    for (const word of ["sober", "nicotine", "craving", "anxiety", "depression",
      "discontent", "satisfaction", "contentment", "cadpems", "pems"])
      expect(surface).not.toContain(word);
  });

  test("missing binding degrades in words; synthetic data escapes", () => {
    const partial = renderDashboard(ozParityDoc(), {}, ozOverlay);
    expect(partial).toContain("◆ no data for binding counter:streak");
    expect(partial).toContain("bindings without data");
    const data = ozParityData();
    data["groups:needs-you"][0].title = "<script>alert(1)</script>";
    const escaped = renderDashboard(ozParityDoc(), data, ozOverlay);
    expect(escaped).not.toContain("<script>alert(1)</script>");
    expect(escaped).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("generalized units", () => {
  test("counter-hero: value, secondary, and honest no-data", () => {
    expect(renderComponent("counter-hero", { value: 9, label: "days", secondary: "also 3" }))
      .toContain("days");
    expect(renderComponent("counter-hero", { label: "days" })).toContain("◆ no data");
    expect(renderComponent("counter-hero", {})).not.toContain(">0<");
  });

  test("multi-axis-series: null is a gap, never zero; axes are glyph+label+dash", () => {
    const axes = [
      { key: "a", label: "axis a", glyph: "◆", polarity: "neg" },
      { key: "b", label: "axis b", glyph: "●", polarity: "pos" },
    ];
    const html = renderComponent("multi-axis-series", [
      { date: "2027-01-01", values: { a: 5, b: 5 } },
      { date: "2027-01-02", values: { a: null } },
      { date: "2027-01-03", values: { a: 5, b: 6 } },
    ], { axes, max: 10 });
    // axis a breaks at the gap (two single points, no polyline through
    // a fake zero); axis b is absent on day two, so also broken.
    expect(html).not.toContain("<polyline");
    // latest readout cell: big value over glyph + label + scale
    expect(html).toContain('<b class="dg-readout-value">5</b>');
    expect(html).toContain("◆ axis a / 10");
    expect(html).toContain('data-search="axis a 5 / 10"');
    expect(html).toContain("gaps are unscored, never zero");
    const joined = renderComponent("multi-axis-series", [
      { date: "2027-01-01", values: { a: 5, b: 5 } },
      { date: "2027-01-02", values: { a: 6, b: 6 } },
    ], { axes, max: 10 });
    expect(joined).toContain("<polyline");
    expect(joined).toContain("stroke-dasharray"); // second axis told apart without color
    expect(renderComponent("multi-axis-series", [], { axes })).toContain("no check-ins yet");
    expect(renderComponent("multi-axis-series", [{ date: "2027-01-01", values: {} }], {}))
      .toContain("no axes declared");
  });

  test("grouped/work/upcoming/chip/digest-link rows carry counts and glyphs", () => {
    const grouped = renderComponent("grouped-list", [
      { title: "one", group: "alpha", status: "needs_you", priority: "high" },
      { title: "two", group: "alpha", status: "working" },
      { title: "three", group: "beta", status: "watching" },
    ], { limit: 1 });
    expect(grouped).toContain("alpha"); expect(grouped).toContain("2 items");
    expect(grouped).toContain("show 1 more");
    expect(grouped).toContain("▲ high priority");
    const work = renderComponent("work-list",
      [{ title: "proj", detail: "where", status: "waiting", stall: "on input", tag: "systems" }]);
    expect(work).toContain("◆ stalled: on input");
    const upcoming = renderComponent("upcoming",
      [{ title: "trip", when: "17:30", legs: [{ label: "back", text: "unknown", status: "unverified" }] }]);
    expect(upcoming).toContain("◆ back"); expect(upcoming).toContain("unknown");
    const chips = renderComponent("chip-row", [{ label: "a" }, { label: "b" }, { label: "c" }], { limit: 2 });
    expect(chips).toContain("+ 1 more");
    const digest = renderComponent("digest-list",
      [{ rank: 1, title: "story", source: "wire", meta: "3 points", url: "https://example.invalid/s" }]);
    expect(digest).toContain('href="https://example.invalid/s"');
    expect(digest).toContain("1. story");
  });
});

describe("sections template and seed", () => {
  test("sections template is taxonomy-free global units and renders", () => {
    const template = loadTemplate("sections");
    expect(validateGrammarDoc(template, globalRegistry).name).toBe("sections");
    for (const unit of unitsOf(template)) expect(unit.component).not.toContain(":");
    const doc = instantiateTemplate(template, { registry: globalRegistry });
    const data = ozParityData();
    data["checkins:axes"] = data["checkins:axes"].map((e) => ({
      ...e, values: { "axis-a": e.values["axis-a"], "axis-b": e.values["axis-e"] },
    }));
    const html = renderDashboard(doc, data);
    expect(html).toContain("days on streak");
    expect(html).toContain("example decision waiting");
  });

  test("seed provisions the oz tenant with the parity doc, synthetic rows only", async () => {
    const store = new Store();
    const summary = await seedDemo(store);
    const oz = store.getByUsername("oz");
    expect(summary.oz.encrypted).toBe(false);
    expect(oz.grammarDoc).toEqual(ozParityDoc());
    expect(() => validateGrammarDoc(oz.grammarDoc,
      { registry: globalRegistry, overlay: ozOverlay })).not.toThrow();
    expect(store.serialize().toLowerCase()).not.toContain("sober");
  });
});

describe("oz parity defects dec 29", () => {
  test("chart connects per-axis scored points across partial entries, breaks >36h", () => {
    const axes = [
      { key: "a", label: "axis a", glyph: "◆", polarity: "neg", color: "#41ff70" },
      { key: "b", label: "axis b", glyph: "●", polarity: "pos", color: "#a4e8b0" },
    ];
    const html = renderComponent("multi-axis-series", [
      { date: "2027-01-01", timestamp: "2027-01-01T12:00:00", values: { a: 5 } },
      { date: "2027-01-01", timestamp: "2027-01-01T18:00:00", values: { b: 5 } },
      { date: "2027-01-02", timestamp: "2027-01-02T12:00:00", values: { a: 6 } },
      { date: "2027-01-02", timestamp: "2027-01-02T18:00:00", values: { b: 6 } },
      { date: "2027-01-05", timestamp: "2027-01-05T12:00:00", values: { a: 1, b: 1 } },
    ], { axes, max: 10 });
    expect((html.match(/<polyline/g) || []).length).toBe(2);
    expect(html).toContain('stroke="#41ff70"');
    expect(html).toContain('stroke="#a4e8b0"');
    expect(html).not.toContain("no scores");
  });
  test("day cards exclude all-null no-scores entries, count retained (oz dec 29)", () => {
    const axes = [{ key: "a", label: "axis a", glyph: "◆", polarity: "neg" }];
    const html = renderComponent("multi-axis-series", [
      { date: "2027-01-01", values: { a: 5 } },
      { date: "2027-01-02", values: { a: null } },
      { date: "2027-01-02", values: {} },
    ], { axes, max: 10, recent: 5 });
    expect(html).toContain("2027-01-01");
    expect(html).not.toContain("no scores");
    expect(html).toContain("3 check-ins");
  });
  test("empty PEMS fields/latest never render label-only rows (oz dec 29)", () => {
    const axes = [{ key: "a", label: "axis a", glyph: "◆", polarity: "neg" }];
    const html = renderComponent("multi-axis-series", [
      { date: "2027-01-01", values: { a: 5 },
        pems: { Physical: "p", Emotional: "", Mental: "  ", Spiritual: "" } },
      { date: "2027-01-02", values: { a: 4 },
        pems: { Physical: "", Emotional: "", Mental: "", Spiritual: "" } },
    ], { axes, max: 10, recent: 5 });
    expect(html).toContain("latest — 2027-01-01");
    expect(html).toContain("<dt>physical</dt>");
    expect(html).not.toContain("<dt>emotional</dt>");
    expect(html).not.toContain("<dt>mental</dt>");
    expect(html).not.toContain("<dt>spiritual</dt>");
  });
  test("entry rows open detail only when taskId present (authed wiring)", () => {
    const authed = renderComponent("grouped-list", [
      { title: "one", group: "g", taskId: "t1", status: "needs_you" },
    ], { limit: 5 });
    expect(authed).toContain('data-entry-open="t1"');
    const pub = renderComponent("grouped-list", [
      { title: "one", group: "g", status: "needs_you" },
    ], { limit: 5 });
    expect(pub).not.toContain("data-entry-open");
  });
});
