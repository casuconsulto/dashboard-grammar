// dashboard grammar v1, slice c: synthetic demo seed.
// javascript/bun. everything here is invented demo data, nothing personal.
//
// - demo tenant: encrypted, varied synthetic rows (tasks, projects, series,
//   counts, records) across groups/statuses/priorities.
// - oz tenant: unencrypted config on the same code path, carrying the
//   parity grammar doc (slice a): the host dashboard's information
//   sections expressed as grammar units, seeded with synthetic
//   section-shaped data only. no real personal data anywhere here;
//   real values arrive through the declared source bindings
//   (PARITY_BINDINGS), which are documented, not wired, in this repo.
// passcodes below are demo-only and printed by the cli on purpose.
//
// run: bun demo/seed.js [storePath]   (default ./data/store.json)
// then: STORE_PATH=<same path> bun src/server.js

import { Store, provisionInstance } from "../src/store.js";
import { encryptContent, randomId } from "../src/crypto.js";
import { addUnit, instantiateTemplate, setSettings, validateGrammarDoc } from "../src/grammar.js";
import { globalRegistry } from "../src/registry.js";

export const DEMO_CREDENTIALS = {
  demo: { username: "demo", passcode: "demo-passcode-1234" },
  oz: { username: "oz", passcode: "oz-demo-passcode-1234" },
};

// grammar doc shape (slice b): panes of units, unit = {id, component,
// binding: "tasks:<group>", title, settings}. component ids are the real
// registry ids; bindings resolve against the seeded task groups.
let unitSeq = 0;
function unit(component, title, binding, settings) {
  unitSeq += 1;
  const u = {
    id: "unit-" + unitSeq + "-" + title.replaceAll(" ", "-"),
    component,
    binding,
    title,
  };
  if (settings) u.settings = settings;
  return u;
}

export function demoDoc() {
  return {
    version: 1,
    name: "demo",
    title: "demo dashboard",
    shell: { banner: true, search: true },
    panes: [
      {
        id: "main",
        label: "main",
        units: [
          unit("count-card", "open items", "counts:open", { label: "open items" }),
          unit("task-list", "tasks", "tasks:tasks", { limit: 20 }),
          unit("catalog-reader", "projects", "catalog:projects", { kind: "projects", limit: 50 }),
        ],
      },
      {
        id: "more",
        label: "more",
        units: [
          unit("series-chart", "series", "series:week", { showValues: true }),
          unit("digest-list", "records", "tasks:records", { limit: 20 }),
        ],
      },
    ],
  };
}

// ---- oz parity (slice a) -------------------------------------------
// the host dashboard's sections, migrated onto grammar units. parity
// is same information sections through the grammar, not a pixel
// clone. banner/pills/search are shell chrome (render.js derives
// counts + status pills from unit data). clean sections are global
// registry units. the two bespoke sections are per-instance overlay
// components in the oz: namespace, delegating to the generalized
// counter-hero / multi-axis-series renders; tenant taxonomy (labels,
// axes, glyphs) is declared in unit settings/data, never hardcoded
// here with real values. synthetic data only — see PARITY_BINDINGS
// for where real values would come from.

export const ozOverlay = {
  "oz:counter-hero": {
    id: "oz:counter-hero",
    purpose: "tenant streak counter band: headline day count, secondary counter, detail line",
    when: "the top-of-page counter this tenant anchors on; labels come from settings/data",
    how: "record {value, label?, secondary?, detail?, status?}; producer computes day counts from its start dates",
    shadow: "shadowing the global counter-hero; real start dates or labels committed to the repo",
    dataShape: "record",
    delegate: "counter-hero",
    settings: globalRegistry["counter-hero"].settings,
    render: (data, settings) => globalRegistry["counter-hero"].render(data, settings),
  },
  "oz:multi-axis-series": {
    id: "oz:multi-axis-series",
    purpose: "tenant check-in chart: paired-polarity axes on one scale, latest chips, averages/highest, recent entries",
    when: "this tenant's recurring multi-dimension check-in; axes declared in unit settings",
    how: "records {date, time?, values:{axisKey:number|null}, detail?}; null is a gap, never zero; glyph+label+dash, never color alone",
    shadow: "shadowing the global multi-axis-series; real scores or axis taxonomy committed to the repo",
    dataShape: "list-of-records",
    delegate: "multi-axis-series",
    settings: globalRegistry["multi-axis-series"].settings,
    render: (data, settings) => globalRegistry["multi-axis-series"].render(data, settings),
  },
};

/** declared source bindings for the parity doc: binding -> shape,
 * record fields, and the real source a producer would read. this is
 * the wiring contract; values are never committed. live producers
 * for these bindings are owed work outside this slice. */
export const PARITY_BINDINGS = {
  "counter:streak": { shape: "record", fields: "value, label, secondary, detail",
    source: "tenant streak module (start dates held by the tenant); producer computes day counts" },
  "checkins:axes": { shape: "list-of-records", fields: "date, time, values{axisKey}, detail",
    source: "tenant check-in entries feed; producer maps scores into values by axis key" },
  "groups:needs-you": { shape: "list-of-records", fields: "title, detail, status, priority, date, group, groupNote",
    source: "tracked items with status needs_you, grouped by area, priority order" },
  "groups:still-on-board": { shape: "list-of-records", fields: "title, detail, status, priority, date, group, groupNote",
    source: "tracked items with any other status, grouped by area, priority order" },
  "basics:today": { shape: "list-of-records", fields: "label",
    source: "tenant at-a-glance fact list" },
  "modules:for-you": { shape: "list-of-records", fields: "title, detail, source",
    source: "tenant rail modules excluding the streak module" },
  "agenda:coming-up": { shape: "list-of-records", fields: "title, when, detail",
    source: "tenant agenda: today entries then upcoming entries" },
  "shared:with-you": { shape: "list-of-records", fields: "title, detail, source",
    source: "spaces shared with the tenant" },
  "travel:today": { shape: "list-of-records", fields: "title, when, place, legs[{label,text,status}], fallback",
    source: "tenant travel plan for the day; unverified legs declared, never guessed" },
  "projects:in-motion": { shape: "list-of-records", fields: "title, detail, status, priority, tag, date, stall",
    source: "tenant project list, stalled/blocked first" },
  "repos:all": { shape: "list-of-records", fields: "title, detail, source, time, meta, url",
    source: "tenant repo list with latest commit per repo" },
  "digest:edition": { shape: "record", fields: "date, overview, editions[{stories,projects}], archive",
    source: "daily digest editions with archive chips" },
  "blog:dailies": { shape: "list-of-records", fields: "title, detail, source, time, url",
    source: "tacitus daily blog entries, public blog api kind=daily" },
};

const SYNTHETIC_AXES = [
  { key: "axis-a", label: "axis a", glyph: "◆", polarity: "neg" },
  { key: "axis-b", label: "axis b", glyph: "▲", polarity: "neg" },
  { key: "axis-c", label: "axis c", glyph: "■", polarity: "neg" },
  { key: "axis-d", label: "axis d", glyph: "▸", polarity: "neg" },
  { key: "axis-e", label: "axis e", glyph: "●", polarity: "pos" },
  { key: "axis-f", label: "axis f", glyph: "○", polarity: "pos" },
  { key: "axis-g", label: "axis g", glyph: "✦", polarity: "pos" },
  { key: "axis-h", label: "axis h", glyph: "▶", polarity: "pos" },
];

/** the oz tenant grammar doc, built through the same builder
 * operations and document format as any tenant: instantiate the
 * blank template shape, addUnit per section, setSettings where a
 * section needs tuning, validate against global + overlay. */
export function ozParityDoc() {
  let doc = instantiateTemplate(
    { version: 1, name: "dashboard", title: "dashboard",
      shell: { banner: true, search: true },
      panes: [{ id: "today", label: "today", units: [] }] },
    { registry: globalRegistry, overlay: ozOverlay });
  const add = (id, component, title, binding, settings) => {
    doc = addUnit(doc, "today", { id, component, title, binding, ...(settings ? { settings } : {}) });
  };
  add("streak-hero", "oz:counter-hero", "streak", "counter:streak", { label: "days on streak" });
  add("checkins", "oz:multi-axis-series", "check-ins", "checkins:axes",
    { axes: SYNTHETIC_AXES, max: 10, limit: 30, recent: 5 });
  add("needs-you", "grouped-list", "needs you", "groups:needs-you", { limit: 5, variant: "cards" });
  add("still-on-board", "grouped-list", "still on the board", "groups:still-on-board", { limit: 5, variant: "board" });
  add("at-a-glance", "chip-row", "today at a glance", "basics:today", { limit: 5 });
  add("for-you", "digest-list", "for you", "modules:for-you", { groupBySource: false, limit: 10 });
  add("coming-up", "upcoming", "coming up", "agenda:coming-up", { limit: 10 });
  add("shared", "digest-list", "shared with you", "shared:with-you", { groupBySource: false, limit: 10 });
  add("travel", "upcoming", "today's travel", "travel:today", { limit: 10 });
  add("projects", "work-list", "projects in motion", "projects:in-motion", { limit: 5, noteLabel: "stalled" });
  add("repos", "digest-list", "repos", "repos:all", { groupBySource: false, layout: "repo", limit: 20 });
  add("digest", "digest-edition", "daily tech digest", "digest:edition", {});
  add("dailies", "digest-list", "dailies", "blog:dailies", { groupBySource: false, limit: 7 });
  doc = setSettings(doc, "checkins", { recent: 5 });
  return validateGrammarDoc(doc, { registry: globalRegistry, overlay: ozOverlay });
}

/** synthetic-but-section-shaped data for every parity binding.
 * invented values, real shapes. rendering this through
 * renderDashboard(doc, data, ozOverlay) is the parity proof. */
export function ozParityData() {
  return {
    "counter:streak": { value: 42, label: "days on streak",
      secondary: "second streak day 17", detail: "synthetic counter detail" },
    "checkins:axes": [
      { date: "2027-01-01", time: "12:00", detail: "synthetic check-in one",
        values: { "axis-a": 3, "axis-b": 4, "axis-c": 2, "axis-d": 5, "axis-e": 6, "axis-f": 5, "axis-g": 4, "axis-h": 7 } },
      { date: "2027-01-02", time: "12:05", detail: "synthetic check-in two, partial",
        values: { "axis-a": 2, "axis-b": null, "axis-c": 3, "axis-d": 4 } },
      { date: "2027-01-03", time: "11:58", detail: "synthetic check-in three",
        values: { "axis-a": 1, "axis-b": 2, "axis-c": 1, "axis-d": 3, "axis-e": 8, "axis-f": 7, "axis-g": 6, "axis-h": 8 } },
    ],
    "groups:needs-you": [
      { title: "example decision waiting", detail: "synthetic summary", status: "needs_you",
        priority: "high", date: "2027-01-03", group: "systems", groupNote: "synthetic group note" },
      { title: "example approval waiting", detail: "another synthetic summary", status: "needs_you",
        priority: "normal", date: "2027-01-02", group: "making" },
    ],
    "groups:still-on-board": [
      { title: "example build in progress", detail: "synthetic progress", status: "working",
        priority: "normal", date: "2027-01-03", group: "systems" },
      { title: "example thing being watched", detail: "synthetic watch", status: "watching",
        priority: "low", date: "2027-01-01", group: "music" },
      { title: "example reply being waited on", detail: "synthetic wait", status: "waiting",
        priority: "normal", date: "2026-12-31", group: "messages" },
    ],
    "basics:today": [
      { label: "synthetic glance fact one" }, { label: "synthetic glance fact two" },
      { label: "synthetic glance fact three" },
    ],
    "modules:for-you": [
      { title: "example rail module", detail: "synthetic module detail", source: "for you" },
    ],
    "agenda:coming-up": [
      { title: "example appointment", when: "today 15:00", detail: "synthetic place" },
      { title: "example upcoming thing", when: "2027-01-05", detail: "synthetic detail" },
    ],
    "shared:with-you": [
      { title: "example shared space", detail: "synthetic shared detail", source: "shared" },
    ],
    "travel:today": [
      { title: "example trip", when: "17:30 – 19:00", place: "synthetic place",
        legs: [
          { label: "there", text: "leave 16:40 · arrive 17:10 · bus 00 (synthetic)" },
          { label: "back", text: "bus time couldn't be verified", status: "unverified" },
        ],
        fallback: "synthetic fallback plan" },
    ],
    "projects:in-motion": [
      { title: "example project alpha", detail: "synthetic where-it-stands", status: "working",
        priority: "high", tag: "systems", date: "2027-01-03" },
      { title: "example project beta", detail: "synthetic standstill", status: "waiting",
        priority: "normal", tag: "making", date: "2026-12-20", stall: "waiting on a synthetic input" },
    ],
    "repos:all": [
      { title: "example-repo", detail: "synthetic repo description", source: "javascript",
        time: "2027-01-03", meta: "abc1234 synthetic commit · main", url: "https://example.invalid/repo" },
      { title: "another-example-repo", detail: "synthetic repo description two", source: "go",
        time: "2027-01-02", meta: "def5678 synthetic commit · main", url: "https://example.invalid/repo-two" },
    ],
    "digest:edition": { date: "2027-01-03", overview: "synthetic edition overview",
      editions: [{ date: "2027-01-03", overview: "synthetic edition overview",
        stories: [{ rank: 1, title: "example story one", detail: "synthetic story summary", source: "wire one", meta: "10 points", url: "https://example.invalid/story-one" }],
        projects: [{ title: "example digest project", detail: "synthetic", url: "https://example.invalid/p" }] }],
      archive: [{ date: "2027-01-02", storyCount: 2, projectCount: 1, label: "2027-01-02 · 2 stories · 1 project" }] },
    "digest:stories": [
      { rank: 1, title: "example story one", detail: "synthetic story summary",
        source: "wire one", meta: "10 points · 4 comments", url: "https://example.invalid/story-one" },
      { rank: 2, title: "example story two", detail: "synthetic story summary two",
        source: "wire two", meta: "8 points · 2 comments", url: "https://example.invalid/story-two" },
    ],
    "digest:projects": [
      { title: "example digest project", detail: "synthetic project description",
        url: "https://example.invalid/digest-project" },
    ],
    "digest:archive": [
      { label: "2027-01-02 · 2 stories · 1 project" },
      { label: "2027-01-01 · 3 stories · 0 projects" },
    ],
    "blog:dailies": [
      { title: "synthetic daily entry one", detail: "invented daily summary", source: "tacitus",
        time: "2027-01-03", url: "https://example.invalid/daily-one" },
      { title: "synthetic daily entry two", detail: "invented daily summary two", source: "tacitus",
        time: "2027-01-02", url: "https://example.invalid/daily-two" },
    ],
  };
}

function ozDoc() {
  return ozParityDoc();
}

const DEMO_ROWS = [
  // group, status, priority, due, title, body, notes
  ["tasks", "open", "high", "2027-01-05", "water the synthetic ferns", "the demo ferns need demo water", "synthetic note: fern rota is invented"],
  ["tasks", "doing", "normal", "2027-01-06", "sort the example inbox", "triage forty imaginary messages", ""],
  ["tasks", "done", "low", "2026-12-20", "file the sample receipts", "all receipts are fictional", ""],
  ["tasks", "blocked", "high", null, "wait on the pretend vendor", "vendor is a placeholder", "blocked on nothing real"],
  ["projects", "doing", "high", "2027-02-01", "project lighthouse (demo)", "build a tiny lighthouse out of sample data", "milestone: lamp"],
  ["projects", "open", "normal", "2027-03-01", "project orchard (demo)", "plant rows of imaginary trees", ""],
  ["projects", "done", "normal", "2026-11-15", "project abacus (demo)", "counted all the demo beads", ""],
  ["series", "open", "normal", null, "series: weekly widget counts", "week 1: 12, week 2: 19, week 3: 17, week 4: 24", "synthetic series values"],
  ["series", "open", "low", null, "series: monthly gadget totals", "jan 40, feb 38, mar 52", ""],
  ["counts", "open", "normal", null, "count: open demo items", "derived from the rows around it", ""],
  ["counts", "open", "low", null, "count: finished demo items", "also derived", ""],
  ["records", "done", "normal", "2026-12-01", "record: demo inspection passed", "inspector was imaginary", "score 9/10 (invented)"],
  ["records", "done", "low", "2026-12-10", "record: sample calibration", "calibrated against a fictional ruler", ""],
  ["records", "open", "high", "2027-01-12", "record: upcoming demo review", "review the synthetic numbers", ""],
];

const OZ_ROWS = [
  ["today", "open", "normal", null, "example item for today", "generic placeholder body", ""],
  ["today", "doing", "high", null, "another example in progress", "", "placeholder note"],
  ["projects", "open", "normal", null, "example project placeholder", "section-shaped demo structure only", ""],
  ["later", "open", "low", null, "example item for later", "", ""],
  ["done", "done", "normal", null, "example finished item", "", ""],
];

export async function seedDemo(store, { demoPasscode = null, includeOz = true } = {}) {
  const summary = {};

  if (!store.getByUsername(DEMO_CREDENTIALS.demo.username)) {
    const { instance, instanceKeyRaw, agentPrivateKeyJwk } = await provisionInstance(store, {
      username: DEMO_CREDENTIALS.demo.username,
      passcode: demoPasscode || DEMO_CREDENTIALS.demo.passcode,
      encrypted: true,
      publicView: false,
      generateAgentKey: true,
      grammarDoc: demoDoc(),
    });
    for (const [group, status, priority, due, title, body, notes] of DEMO_ROWS) {
      instance.tasks.push({
        id: randomId("task_"),
        status, priority, due, group,
        contentCipher: await encryptContent(instanceKeyRaw, { title, body, notes }),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    store.save();
    summary.demo = {
      username: instance.username,
      passcode: demoPasscode || DEMO_CREDENTIALS.demo.passcode,
      instanceId: instance.id,
      encrypted: true,
      taskCount: instance.tasks.length,
      // shown once by the cli so an agent demo can decrypt; never stored.
      agentPrivateKeyJwk,
    };
  }

  if (includeOz && !store.getByUsername(DEMO_CREDENTIALS.oz.username)) {
    const { instance } = await provisionInstance(store, {
      ...DEMO_CREDENTIALS.oz,
      encrypted: false,
      publicView: false,
      grammarDoc: ozDoc(),
      overlay: ozOverlay,
    });
    for (const [group, status, priority, due, title, body, notes] of OZ_ROWS) {
      instance.tasks.push({
        id: randomId("task_"),
        status, priority, due, group,
        content: { title, body, notes },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    store.save();
    summary.oz = {
      username: instance.username,
      passcode: DEMO_CREDENTIALS.oz.passcode,
      instanceId: instance.id,
      encrypted: false,
      taskCount: instance.tasks.length,
    };
  }

  return summary;
}

if (import.meta.main) {
  const storePath = process.argv[2] || process.env.STORE_PATH || "./data/store.json";
  const store = new Store({ path: storePath });
  const summary = await seedDemo(store);
  console.log(`seeded demo store at ${storePath}`);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`run: STORE_PATH=${storePath} bun src/server.js`);
}

/** synthetic data for the demo doc bindings, same shapes the server
 * producer emits — used by the static fallback so it renders from the
 * same renderer + data as the live demo. */
export function demoData() {
  const rows = DEMO_ROWS.map(([group, status, priority, due, title, body]) =>
    ({ group, status, priority, due, title, detail: body, summary: body, body, source: group }));
  const byGroup = (g) => rows.filter((r) => r.group === g);
  return {
    "counts:open": { value: rows.filter((r) => r.status !== "done").length, label: "open items", status: "ok" },
    "tasks:tasks": byGroup("tasks"),
    "catalog:projects": byGroup("projects"),
    "series:week": [...new Set(rows.map((r) => r.group))].map((g) => ({ label: g, value: byGroup(g).length })),
    "tasks:records": byGroup("records"),
  };
}
