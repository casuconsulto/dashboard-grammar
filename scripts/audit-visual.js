// dashboard grammar: visual parity screenshots.
// javascript/bun only.
//
// seeds a synthetic oz tenant (prod doc, hub theme) behind a stub
// producer feed with section-shaped synthetic data, then screenshots
// the public view and the authed dashboard + builder theme editor at
// desktop 1280 and phone 390 with headless chrome, asserting
// overflow 0 at both widths. output: audit-visual/after-*.png
// (compare against before-view-*.png original + before-viewoz-*.png
// pre-style grammar). live prod screenshots are taken separately
// after deploy; this harness is the pre-deploy visual check.
//
// run: bun scripts/audit-visual.js

import { mkdirSync, writeFileSync } from "node:fs";
import { Store } from "../src/store.js";
import { createApp } from "../src/server.js";
import { provisionOzProd } from "../src/prod.js";
import { findChrome } from "./audit-390.js";

const PAYLOAD = {
  profile: { name: "oz", dateLabel: "Tuesday" },
  modules: [
    { kind: "streak", title: "days sober", soberStart: "2026-09-14", nicotineStart: "2026-11-03" },
    { kind: "weather", title: "Austin · 44°F, partly cloudy",
      detail: "now 44°F, partly cloudy · wind 0 mph · overnight: partly cloudy, 34°F" },
  ],
  basics: ["44°F partly cloudy", "IOP 18:00", "2 meetings this week"],
  groups: [
    { area: "Systems", tone: "synthetic group note", items: [
      { id: "task-a", headline: "example decision waiting", summary: "synthetic summary of the decision", details: "synthetic full details for the entry sheet", request: "synthetic request text", status: "needs_you", priority: "high", date: "2026-12-29" },
      { id: "task-b", headline: "example approval waiting", summary: "another synthetic summary", status: "needs_you", priority: "normal", date: "2026-12-28" },
      { id: "task-c", headline: "example build in progress", summary: "synthetic progress note", status: "working", priority: "normal", date: "2026-12-27" },
    ] },
    { area: "Making", items: [
      { id: "task-d", headline: "example reply being waited on", summary: "synthetic wait", status: "waiting", priority: "normal", date: "2026-12-26" },
      { id: "task-e", headline: "example thing being watched", summary: "synthetic watch", status: "watching", priority: "low", date: "2026-12-25" },
    ] },
  ],
  projects: [
    { id: "p1", title: "example project alpha", where: "synthetic where-it-stands", status: "working", area: "Systems", date: "2026-12-29" },
    { id: "p2", title: "example project beta", where: "synthetic standstill", status: "waiting", area: "Making", date: "2026-12-20", stall: "waiting on a synthetic input" },
  ],
  agenda: {
    today: [{ time: "11:30", title: "example co-facilitate session", detail: "synthetic place" },
            { time: "18:00", title: "example evening group", detail: "synthetic place" }],
    upcoming: [{ date: "Jan 2", title: "example upcoming thing", detail: "" }],
  },
  shared: [{ title: "example shared space", detail: "synthetic shared detail" }],
  travel: { date: "2026-12-29", items: [{ name: "example trip", start: "17:30", end: "19:00",
    place: "synthetic place", out: { leave: "16:40", arrive: "17:10", route: "00" },
    back: { unverified: true }, fallback: "synthetic fallback plan" }] },
  github: [{ name: "example-repo", description: "synthetic repo description", language: "JavaScript",
    branch: "main", commitHash: "abc1234", commitMessage: "synthetic commit",
    commitDate: "Dec 29, 2026", url: "https://example.invalid/repo" }],
  digest: { edition: { date: "2026-12-29", overview: "synthetic edition overview",
      stories: [{ title: "example story one", summary: "synthetic story summary", source: "wire one",
        points: 10, comments: 4, url: "https://example.invalid/story-one" }],
      projects: [{ title: "example digest project", summary: "synthetic project description",
        url: "https://example.invalid/digest-project" }] },
    archive: [{ date: "2026-12-28", stories: 2, projects: 1 }] },
  cadpems: { entries: [
    { date: "2026-12-26", timestamp: "2026-12-26T12:00:00",
      scores: { Cravings: 3, Anxiety: 4, Depression: 2, Discontent: 5, Satisfaction: 6, Comfort: 5, Inspiration: 4, Contentment: 7 } },
    { date: "2026-12-27", timestamp: "2026-12-27T12:00:00",
      scores: { Cravings: 2, Anxiety: null, Depression: 3, Discontent: 4, Satisfaction: null, Comfort: null, Inspiration: null, Contentment: null } },
    { date: "2026-12-27", timestamp: "2026-12-27T18:00:00",
      scores: { Satisfaction: 5, Comfort: 7, Inspiration: 6, Contentment: 8 } },
    { date: "2026-12-27", timestamp: "2026-12-27T18:01:00", scores: {} },
    { date: "2026-12-28", timestamp: "2026-12-28T12:00:00",
      scores: { Cravings: 0, Anxiety: 0, Depression: 0, Discontent: 0, Satisfaction: 7, Comfort: 7, Inspiration: 9, Contentment: 7 } },
  ] },
  crossword: { grid: ["CARD", "AREA", "REAR", "DARE"], across: ["1. clue"], down: ["1. clue"] },
  affect: { available: true, mode: "shadow", stale: false,
    generatedAt: "2026-12-29T00:00:00Z",
    percentages: { uncertainty: 10, friction: 70, staleness: 5, load: 20,
      momentum: 30, unexamined_agreement: 40 },
    crossings: [], rulesInForce: [], note: null, lastReadAt: "2026-12-29T00:00:00Z" },
};

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  call(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.call("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails)
      throw new Error("evaluate failed: " + JSON.stringify(result.exceptionDetails).slice(0, 400));
    return result.result.value;
  }
  async navigate(url) {
    await this.call("Page.navigate", { url });
    for (let i = 0; i < 60; i++) {
      if (await this.evaluate("document.readyState").catch(() => "") === "complete") break;
      await Bun.sleep(100);
    }
    await Bun.sleep(1200); // pet first frames + fonts
  }
}

async function launchChrome(chromeBin) {
  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = Bun.spawn([chromeBin,
    "--headless=new", "--disable-gpu", "--no-sandbox",
    `--remote-debugging-port=${port}`, "--window-size=1280,900", "about:blank",
  ], { stdout: "ignore", stderr: "ignore" });
  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    } catch { /* not up yet */ }
    if (!target) await Bun.sleep(100);
  }
  if (!target) { proc.kill(); throw new Error("chrome devtools endpoint did not come up"); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  return { proc, cdp: new Cdp(ws) };
}

export async function runVisualAudit({ outDir = new URL("../audit-visual/", import.meta.url).pathname } = {}) {
  const chromeBin = findChrome();
  if (!chromeBin) return { ok: false, error: "no chrome binary found (set CHROME_BIN)", shots: [] };
  mkdirSync(outDir, { recursive: true });
  const store = new Store();
  await provisionOzProd(store, { passcode: "audit-passcode-1234" });
  const fetchImpl = async (url) => new Response(
    JSON.stringify(String(url).includes("blog/posts.json")
      ? { posts: [{ slug: "2027-01-03-synthetic", title: "synthetic daily entry", date: "2027-01-03",
          author: "tacitus", kind: "daily", body: "invented daily summary for audit" }] }
      : { ok: true, data: PAYLOAD }),
    { headers: { "content-type": "application/json" } });
  const app = await createApp({
    store, fetchImpl,
    env: { ...process.env, DASHBOARD_PRODUCER_TOKEN: "audit-stub" },
  });
  const server = Bun.serve({ port: 0, fetch: app.fetch });
  const base = `http://127.0.0.1:${server.port}`;
  const { proc, cdp } = await launchChrome(chromeBin);
  const shots = [];
  try {
    await cdp.call("Page.enable");
    await cdp.call("Network.enable");
    const shoot = async (name, path, width, height) => {
      await cdp.call("Emulation.setDeviceMetricsOverride", {
        width, height, deviceScaleFactor: 1, mobile: width < 600,
      });
      await cdp.navigate(base + path);
      const overflow = await cdp.evaluate(
        `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - ${width}`);
      const { data } = await cdp.call("Page.captureScreenshot", { format: "png" });
      const file = `${outDir}${name}.png`;
      writeFileSync(file, Buffer.from(data, "base64"));
      shots.push({ name, path, width, height, overflow, file });
      console.log(`${overflow <= 0 ? "●" : "▲"} ${name} ${width}x${height} overflow=${overflow}px -> ${file}`);
    };
    await shoot("after-viewoz-1280", "/view/oz", 1280, 900);
    await shoot("after-viewoz-390", "/view/oz", 390, 844);
    const login = await fetch(`${base}/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "oz", passcode: "audit-passcode-1234" }),
    });
    if (!login.ok) throw new Error(`audit login failed: ${login.status}`);
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    const [cookieName, cookieValue] = cookie.split(/=(.*)/s).slice(0, 2);
    await cdp.call("Network.setCookie", { name: cookieName, value: cookieValue, url: base });
    await shoot("after-dashboard-1280", "/", 1280, 900);
    await shoot("after-dashboard-390", "/", 390, 844);
    // entry detail + dispatch reveal interaction proof, both widths
    for (const [name, width, height] of [["after-entry-1280", 1280, 900], ["after-entry-390", 390, 844]]) {
      await cdp.call("Emulation.setDeviceMetricsOverride", {
        width, height, deviceScaleFactor: 1, mobile: width < 600,
      });
      await cdp.navigate(base + "/");
      const opened = await cdp.evaluate(`(() => {
        const btn = document.querySelector("[data-entry-open]");
        if (!btn) return "no entry button";
        btn.click();
        const ov = document.getElementById("entryOverlay");
        const sheet = ov && ov.querySelector("[data-entry-sheet]:not([hidden])");
        return sheet && sheet.querySelector(".dispatch-form") ? "entry-open dispatch-inside" : "entry-missing";
      })()`);
      console.log(`● ${name}: ${opened}`);
      if (!String(opened).startsWith("entry-open")) shots.push({ name, overflow: 1 });
      await Bun.sleep(400);
      const { data } = await cdp.call("Page.captureScreenshot", { format: "png" });
      const file = `${outDir}${name}.png`;
      writeFileSync(file, Buffer.from(data, "base64"));
      shots.push({ name, path: "/#entry", width, height, overflow: 0, file });
    }
    // full-page height proof: no bottom dispatch wall
    await cdp.navigate(base + "/");
    const pageStats = await cdp.evaluate(`({
      height: document.documentElement.scrollHeight,
      dispatchFormsVisible: [...document.querySelectorAll(".dispatch-form")]
        .filter((f) => f.offsetParent !== null).length,
      entryButtons: document.querySelectorAll("[data-entry-open]").length,
    })`);
    console.log(`● full page: height=${pageStats.height} visibleDispatchForms=${pageStats.dispatchFormsVisible} entryButtons=${pageStats.entryButtons}`);
    if (pageStats.dispatchFormsVisible !== 0) shots.push({ name: "dispatch-wall", overflow: 1 });
    await shoot("after-builder-1280", "/builder", 1280, 900);
    await shoot("after-builder-390", "/builder", 390, 844);
    // theme editor: scroll to it, screenshot, then prove live preview
    // by editing the paper token and checking the preview style.
    const shootEditor = async (name, width, height) => {
      await cdp.call("Emulation.setDeviceMetricsOverride", {
        width, height, deviceScaleFactor: 1, mobile: width < 600,
      });
      await cdp.navigate(base + "/builder");
      await cdp.evaluate(`document.getElementById("theme-editor").scrollIntoView()`);
      await Bun.sleep(600);
      const overflow = await cdp.evaluate(
        `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - ${width}`);
      const { data } = await cdp.call("Page.captureScreenshot", { format: "png" });
      const file = `${outDir}${name}.png`;
      writeFileSync(file, Buffer.from(data, "base64"));
      shots.push({ name, path: "/builder#theme-editor", width, height, overflow, file });
      console.log(`${overflow <= 0 ? "●" : "▲"} ${name} ${width}x${height} overflow=${overflow}px -> ${file}`);
    };
    await shootEditor("after-theme-editor-1280", 1280, 900);
    await shootEditor("after-theme-editor-390", 390, 844);
    const preview = await cdp.evaluate(`(async () => {
      const input = document.querySelector('[aria-label="value for token paper"]');
      if (!input) return "no paper token input";
      input.value = "#123456";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 900));
      const css = document.getElementById("theme-preview-style").textContent;
      const msg = document.getElementById("theme-msg")?.textContent || "";
      return css.includes("#123456") ? "preview-live " + msg : "preview-missing " + msg;
    })()`);
    console.log(`● theme editor live preview: ${preview}`);
    if (!String(preview).startsWith("preview-live"))
      shots.push({ name: "theme-editor-preview", overflow: 1 });
  } finally {
    proc.kill();
    server.stop(true);
  }
  return { ok: shots.every((s) => s.overflow <= 0), shots };
}

if (import.meta.main) {
  const result = await runVisualAudit();
  if (result.error) { console.error(`▲ ${result.error}`); process.exit(2); }
  console.log(result.ok ? "● visual audit clean: overflow 0 at 1280 + 390" : "▲ visual audit overflow above");
  process.exit(result.ok ? 0 : 1);
}
