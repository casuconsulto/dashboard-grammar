// dashboard grammar: rendered 390px audit.
//
// headless chrome at 390x844 against a locally seeded synthetic store:
// login page, demo dashboard + builder, oz parity dashboard + builder,
// and the public /view/oz (public view flipped on in the audit store).
// asserts programmatically, per page:
// - no horizontal overflow: document/body scrollWidth <= 390 and no
//   visible element extends past the right edge (overflow = 0).
// - status is never color alone (spot check): status/priority chips
//   and pills carry glyph + text.
// - autocomplete is never "off". login is the IdP redirect now
//   (unified auth slice 2): the audit drives a synthetic IdP and
//   audits the tenant picker + unlock pages instead of a local
//   passcode form.
//
// run: bun scripts/audit-390.js   (CHROME_BIN overrides chrome lookup)
// exit 0 = clean, 1 = findings, 2 = no chrome binary found.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { createApp } from "../src/server.js";
import { seedDemo, DEMO_CREDENTIALS } from "../demo/seed.js";
import { makeSyntheticIdp, TEST_CLIENT } from "../tests/oidc-helper.js";

export const VIEWPORT = { width: 390, height: 844 };

export function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    join(homedir(), "tmp-browsers/chrome-linux64/chrome"),
    "/opt/meta-chromium/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

// in-page probe, stringified into Runtime.evaluate.
const PROBE = `(() => {
  const width = ${VIEWPORT.width};
  const offenders = [];
  for (const el of document.querySelectorAll("body *")) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.right > width + 0.5 || rect.left < -0.5) {
      offenders.push({
        tag: el.tagName.toLowerCase(),
        className: String(el.className || "").slice(0, 60),
        left: Math.round(rect.left), right: Math.round(rect.right),
        text: (el.textContent || "").trim().slice(0, 60),
      });
      if (offenders.length >= 12) break;
    }
  }
  const glyphText = /^[○◐●■▽▲◆◇▸▣□◎◉⚿✓✕⌛▦]/;
  const chips = [...document.querySelectorAll(".chip, .dg-pill")]
    .map((el) => (el.textContent || "").trim()).filter(Boolean);
  const statusWords = /\\b(open|doing|done|blocked|high|normal|low|encrypted|unencrypted|public view|need attention|nothing blocked|items|active|revoked|expired)\\b/;
  const colorAlone = chips.filter((t) => statusWords.test(t) && !glyphText.test(t) && !/\\(\\d+\\)/.test(t));
  return {
    innerWidth: window.innerWidth,
    docScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : null,
    overflowX: Math.max(document.documentElement.scrollWidth,
      document.body ? document.body.scrollWidth : 0) - width,
    offenders,
    chipsChecked: chips.length,
    colorAlone,
    autocompleteOff: document.querySelectorAll('[autocomplete="off"]').length,
    usernameAutocomplete: document.querySelector("#username")?.getAttribute("autocomplete") || null,
    passcodeAutocomplete: document.querySelector("#passcode")?.getAttribute("autocomplete") || null,
    title: document.title,
  };
})()`;

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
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
      throw new Error("page evaluate failed: " + JSON.stringify(result.exceptionDetails).slice(0, 400));
    return result.result.value;
  }
  async navigate(url) {
    await this.call("Page.navigate", { url });
    // wait for load + builder fetches to settle
    for (let i = 0; i < 60; i++) {
      const state = await this.evaluate("document.readyState").catch(() => "");
      if (state === "complete") break;
      await Bun.sleep(100);
    }
    await Bun.sleep(700);
  }
}

async function launchChrome(chromeBin) {
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = Bun.spawn([chromeBin,
    "--headless=new", "--disable-gpu", "--no-sandbox",
    `--remote-debugging-port=${port}`,
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    "about:blank",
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

export async function runAudit({ chromeBin = findChrome() } = {}) {
  if (!chromeBin) return { ok: false, error: "no chrome binary found (set CHROME_BIN)", pages: [] };
  const store = new Store();
  await seedDemo(store);
  const oz = store.getByUsername("oz");
  if (oz) {
    oz.publicView = true; // audit-only: exercise /view/oz at 390px
    // audit the hub visual structure (prod style), not just default:
    // rail/wide layout, readout cells, pet, selector sheet chrome.
    oz.grammarDoc.title = "oz's muse dash";
    oz.grammarDoc.shell = { ...(oz.grammarDoc.shell || {}), theme: "hub" };
  }
  const idp = await makeSyntheticIdp();
  idp.register("demo", idp.memberScopes(store, "demo"));
  idp.register("oz", ["*:*"]);
  idp.register("nobody", ["dashboard:builder:use"]);
  const app = await createApp({ store, oidc: TEST_CLIENT,
    fetchImpl: idp.fetchImpl });
  const server = Bun.serve({ port: 0, fetch: app.fetch });
  const base = `http://127.0.0.1:${server.port}`;
  const { proc, cdp } = await launchChrome(chromeBin);
  const pages = [];
  try {
    await cdp.call("Page.enable");
    await cdp.call("Network.enable");
    await cdp.call("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT.width, height: VIEWPORT.height,
      deviceScaleFactor: 2, mobile: true,
    });

    const auditPage = async (name, path) => {
      await cdp.navigate(base + path);
      const probe = await cdp.evaluate(PROBE);
      const findings = [];
      if (probe.innerWidth !== VIEWPORT.width) findings.push(`innerWidth ${probe.innerWidth} != ${VIEWPORT.width}`);
      if (probe.overflowX > 0) findings.push(`horizontal overflow ${probe.overflowX}px`);
      for (const o of probe.offenders) findings.push(`element past edge: <${o.tag} class="${o.className}"> left=${o.left} right=${o.right} "${o.text}"`);
      if (probe.colorAlone.length) findings.push(`status without glyph: ${probe.colorAlone.join(" | ")}`);
      if (probe.autocompleteOff) findings.push(`${probe.autocompleteOff} element(s) with autocomplete="off"`);
      pages.push({ name, path, ...probe, findings, ok: findings.length === 0 });
    };

    const loginAs = async (username, unlockSecret) => {
      const login = await fetch(`${base}/login`, { redirect: "manual" });
      const authorize = new URL(login.headers.get("location"));
      const code = idp.issueCode(username, {
        nonce: authorize.searchParams.get("nonce"),
        challenge: authorize.searchParams.get("code_challenge"),
        scope: authorize.searchParams.get("scope"),
      });
      const pending = (login.headers.getSetCookie() || [])
        .find((c) => c.includes("_pending="));
      const callback = await fetch(
        `${base}/auth/callback?code=${code}&state=${authorize.searchParams.get("state")}`,
        { redirect: "manual",
          headers: { cookie: pending.split(";")[0] } });
      if (callback.status !== 303)
        throw new Error(`audit login failed for ${username}: ${callback.status}`);
      const cookie = (callback.headers.getSetCookie() || [])
        .find((c) => c.startsWith("__Host-dg_session=")).split(";")[0];
      const [cookieName, cookieValue] = cookie.split(/=(.*)/s).slice(0, 2);
      await cdp.call("Network.setCookie",
        { name: cookieName, value: cookieValue, url: base,
          secure: true, path: "/" });
      if (unlockSecret) {
        const me = await (await fetch(`${base}/api/me`,
          { headers: { cookie } })).json();
        if (!me.keyLocked) return cookie; // unencrypted tenant
        const unlock = await fetch(`${base}/unlock`, {
          method: "POST", redirect: "manual",
          headers: { cookie,
            "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(
            { secret: unlockSecret, csrf: me.csrfToken }).toString(),
        });
        if (unlock.status !== 303)
          throw new Error(`audit unlock failed for ${username}: ${unlock.status}`);
      }
      return cookie;
    };

    await loginAs("nobody");
    await auditPage("tenant picker (no grant)", "/");
    for (const [name, creds] of [["demo", DEMO_CREDENTIALS.demo],
                                 ["oz parity", DEMO_CREDENTIALS.oz]]) {
      await loginAs(creds.username, creds.passcode);
      await auditPage(`${name} dashboard`, "/");
      await auditPage(`${name} builder`, "/builder");
    }
    await loginAs("demo");
    await auditPage("unlock", "/unlock");
    await auditPage("public view oz", "/view/oz");
  } finally {
    proc.kill();
    server.stop(true);
  }
  return { ok: pages.every((p) => p.ok), viewport: VIEWPORT, pages };
}

if (import.meta.main) {
  const result = await runAudit();
  if (result.error) { console.error(`▲ ${result.error}`); process.exit(2); }
  for (const page of result.pages) {
    console.log(`${page.ok ? "●" : "▲"} ${page.name} (${page.path}) innerWidth=${page.innerWidth} ` +
      `scrollWidth=${page.docScrollWidth} overflow=${page.overflowX}px chips=${page.chipsChecked}`);
    for (const finding of page.findings) console.log(`  ▲ ${finding}`);
  }
  console.log(result.ok ? "● 390px audit clean: overflow 0 on every page" : "▲ 390px audit findings above");
  process.exit(result.ok ? 0 : 1);
}
