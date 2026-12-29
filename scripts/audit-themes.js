// theme selector + builder overflow reproduction/audit.
// seeds oz tenant with real-shaped long affect strings, logs in,
// clicks theme, clicks every catalogue theme in selector, measures
// overflow + computed colours desktop/390, builder overflow elements.
import { mkdirSync, writeFileSync } from "node:fs";
import { Store } from "../src/store.js";
import { createApp } from "../src/server.js";
import { provisionOzProd } from "../src/prod.js";
import { findChrome } from "./audit-390.js";

const PAYLOAD = {
  profile: { name: "oz", dateLabel: "Tuesday" },
  modules: [{ kind: "streak", title: "days sober", soberStart: "2026-09-14", nicotineStart: "2026-11-03" }],
  basics: ["44°F partly cloudy", "IOP 18:00"],
  groups: [{ area: "Systems", items: [
    { id: "task-a", headline: "example decision waiting with a reasonably long headline text", summary: "synthetic summary", details: "details", request: "request", status: "needs_you", priority: "high", date: "2026-12-29" },
    { id: "task-b", headline: "example build in progress", summary: "synthetic", status: "working", priority: "normal", date: "2026-12-27" },
  ] }],
  projects: [{ id: "p1", title: "example project", where: "synthetic where", status: "working", area: "Systems", date: "2026-12-29" }],
  agenda: { today: [{ time: "18:00", title: "example group" }], upcoming: [] },
  shared: [], travel: { date: "2026-12-29", items: [] },
  github: [{ name: "example-repo", description: "synthetic", language: "JavaScript", branch: "main", commitHash: "abc1234", commitMessage: "synthetic commit message that is long", commitDate: "Dec 29, 2026", url: "https://example.invalid/r" }],
  digest: { edition: { date: "2026-12-29", overview: "synthetic overview", stories: [{ title: "story", summary: "summary", source: "wire", points: 1, comments: 0, url: "https://example.invalid/s" }], projects: [] },
    archive: [{ date: "2026-12-28", stories: [{ title: "old story", summary: "old summary", source: "wire", url: "https://example.invalid/old" }], projects: [] }] },
  cadpems: { entries: [
    { date: "2026-12-26", timestamp: "2026-12-26T12:00:00", scores: { Cravings: 3, Anxiety: 4, Depression: 2, Discontent: 5, Satisfaction: 6, Comfort: 5, Inspiration: 4, Contentment: 7 }, pems: "synthetic pems note", process: "synthetic process note", problems: "synthetic problems note" },
    { date: "2026-12-28", timestamp: "2026-12-28T12:00:00", scores: { Cravings: 0, Anxiety: 0, Depression: 0, Discontent: 0, Satisfaction: 7, Comfort: 7, Inspiration: 9, Contentment: 7 } },
  ] },
  crossword: { date: "2026-12-29", grid: ["CARD", "AREA", "REAR", "DARE"], solution: ["CARD", "AREA", "REAR", "DARE"],
    across: [{ n: 1, clue: "synthetic across clue" }], down: [{ n: 1, clue: "synthetic down clue" }] },
  affect: { available: true, mode: "shadow", stale: false, generatedAt: "2026-12-29T07:43:24.860Z",
    percentages: { uncertainty: 100, friction: 0, staleness: 0, load: 90, momentum: 100, unexamined_agreement: 100 },
    crossings: [{ text: "uncertainty 100%↑ ≥60% rule in force; load 90%↑ ≥60% rule in force; momentum 100%↑ ≥60% rule in force; agreement 100%↑ ≥60% rule in force" }],
    rulesInForce: ["uncertainty>=60%: visible verify-before-asserting, proof levels named; momentum>=60%: larger slices allowed, agreement>=60%: weak spot or check before any validation"],
    note: "shadow: computed/logged, not injected, no behavior modulation", lastReadAt: "2026-12-29T07:43:24.860Z" },
};

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener("message", (e) => { const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }); }
  call(method, params = {}) { const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params })); }); }
  async evaluate(expression) {
    const r = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("eval: " + JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result.value; }
  async navigate(url) { await this.call("Page.navigate", { url });
    for (let i = 0; i < 80; i++) { if (await this.evaluate("document.readyState").catch(() => "") === "complete") break; await Bun.sleep(100); }
    await Bun.sleep(1500); }
}

async function launch(chromeBin) {
  const port = 9800 + Math.floor(Math.random() * 150);
  const proxy = process.env.https_proxy || process.env.HTTPS_PROXY;
  const proc = Bun.spawn([chromeBin, "--headless=new", "--disable-gpu", "--no-sandbox",
    ...(proxy ? [`--proxy-server=${proxy}`] : []),
    `--remote-debugging-port=${port}`, "--window-size=1280,900", "about:blank"],
    { stdout: "ignore", stderr: "ignore" });
  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl); } catch {}
    if (!target) await Bun.sleep(100); }
  if (!target) { proc.kill(); throw new Error("chrome devtools did not come up"); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
  return { proc, cdp: new Cdp(ws) };
}

const OVERFLOW_ELS = `(() => {
  const w = document.documentElement.clientWidth;
  const bad = [];
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > w + 1 || r.left < -1) && getComputedStyle(el).overflowX !== "auto")
      bad.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), id: el.id || "",
        left: Math.round(r.left), right: Math.round(r.right), w });
    if (bad.length >= 12) break;
  }
  return { scrollW: document.documentElement.scrollWidth, clientW: w,
    overflow: document.documentElement.scrollWidth - w, bad };
})()`;

export async function runThemeAudit({ outDir = new URL("../audit-visual/", import.meta.url).pathname } = {}) {
  const chromeBin = findChrome();
  if (!chromeBin) return { ok: false, error: "no chrome" };
  mkdirSync(outDir, { recursive: true });
  const store = new Store();
  await provisionOzProd(store, { passcode: "audit-passcode-1234" });
  const fetchImpl = async (url) => {
    if (String(url).includes("themes.casuconsulto.click")) return fetch(url);
    return new Response(JSON.stringify({ ok: true, data: PAYLOAD }),
      { headers: { "content-type": "application/json" } });
  };
  const app = await createApp({ store, fetchImpl, env: { ...process.env, DASHBOARD_PRODUCER_TOKEN: "audit-stub" } });
  const server = Bun.serve({ port: 0, fetch: app.fetch });
  const base = `http://127.0.0.1:${server.port}`;
  const { proc, cdp } = await launch(chromeBin);
  const results = { themes: [], builder: [], shots: [] };
  try {
    await cdp.call("Page.enable"); await cdp.call("Network.enable");
    const login = await fetch(`${base}/login`, { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "oz", passcode: "audit-passcode-1234" }) });
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    const [cn, cv] = cookie.split(/=(.*)/s).slice(0, 2);
    await cdp.call("Network.setCookie", { name: cn, value: cv, url: base });
    const shoot = async (name) => {
      const { data } = await cdp.call("Page.captureScreenshot", { format: "png" });
      const file = `${outDir}${name}.png`;
      writeFileSync(file, Buffer.from(data, "base64")); results.shots.push(file); return file; };

    for (const [label, width, height] of [["1280", 1280, 900], ["1080", 1080, 900], ["390", 390, 844]]) {
      await cdp.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await cdp.navigate(base + "/builder");
      const b = await cdp.evaluate(OVERFLOW_ELS);
      results.builder.push({ label, ...b });
      console.log(`builder ${label}: overflow=${b.overflow} bad=${JSON.stringify(b.bad.slice(0, 5))}`);
      await cdp.evaluate(`document.getElementById("theme-editor")?.scrollIntoView()`);
      await Bun.sleep(400); await shoot(`theme-builder-${label}`);
    }

    // dashboard + selector click-through every theme
    await cdp.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.navigate(base + "/");
    if (!await cdp.evaluate(`!!window.CasuThemes`)) {
      const js = await (await fetch("https://themes.casuconsulto.click/selector.js")).text();
      const css = await (await fetch("https://themes.casuconsulto.click/selector.css")).text();
      await cdp.evaluate(`(() => { const st=document.createElement("style"); st.textContent=${JSON.stringify(css)}; document.head.append(st); return true; })()`);
      await cdp.evaluate(js);
      await Bun.sleep(500);
    }
    const hasSelector = await cdp.evaluate(`!!window.CasuThemes`);
    console.log("CasuThemes loaded:", hasSelector);
    await cdp.evaluate(`document.getElementById("themeBtn")?.click()`);
    await Bun.sleep(1200);
    await shoot("theme-selector-open-1280");
    const buttons = await cdp.evaluate(`[...document.querySelectorAll("#casuMount button")].map((b,i)=>({i, text:b.textContent.trim().slice(0,40), cls:String(b.className).slice(0,40)}))`);
    console.log("selector buttons:", JSON.stringify(buttons).slice(0, 1200));
    // click each distinct theme-ish button, record state
    const count = buttons.length;
    for (let i = 0; i < count; i++) {
      const before = await cdp.evaluate(`document.documentElement.dataset.theme || ""`);
      await cdp.evaluate(`document.querySelectorAll("#casuMount button")[${i}]?.click()`);
      await Bun.sleep(350);
      const state = await cdp.evaluate(`(() => {
        const cs = getComputedStyle(document.body);
        const unit = document.querySelector(".dg-unit");
        const ucs = unit ? getComputedStyle(unit) : null;
        return { theme: document.documentElement.dataset.theme || "",
          palette: document.documentElement.dataset.palette || "",
          font: document.documentElement.dataset.font || "",
          bodyBg: cs.backgroundColor, bodyColor: cs.color,
          unitBg: ucs?.backgroundColor, unitColor: ucs?.color,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          cookie: document.cookie.includes("casu-theme") };
      })()`);
      if (state.theme !== before || i < 3)
        results.themes.push({ i, label: buttons[i]?.text, ...state });
      console.log(`click ${i} ${buttons[i]?.text}: theme=${state.theme} palette=${state.palette} font=${state.font} bg=${state.bodyBg} ink=${state.bodyColor} unit=${state.unitBg}/${state.unitColor} overflow=${state.overflow}`);
    }
    await shoot("theme-after-clicks-1280");
    // reload persistence
    await cdp.navigate(base + "/");
    const persisted = await cdp.evaluate(`document.documentElement.dataset.theme || ""`);
    console.log("persisted theme after reload:", persisted);
    results.persisted = persisted;
    await shoot("theme-persisted-1280");
    // public view unaffected (no selector, hub)
    await cdp.navigate(base + "/view/oz");
    const pub = await cdp.evaluate(`({ theme: document.documentElement.dataset.theme || "",
      selectorBtn: !!document.getElementById("themeBtn"),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
    console.log("public:", JSON.stringify(pub)); results.public = pub;
    await shoot("theme-public-1280");
  } finally { proc.kill(); server.stop(true); }
  const ok = results.builder.every((b) => b.overflow <= 0) &&
    results.themes.every((t) => t.overflow <= 0) && (results.public?.overflow ?? 0) <= 0;
  return { ok, ...results };
}

if (import.meta.main) {
  const r = await runThemeAudit();
  if (r.error) { console.error(r.error); process.exit(2); }
  console.log(r.ok ? "● theme audit clean" : "▲ theme audit findings above");
  process.exit(r.ok ? 0 : 1);
}
