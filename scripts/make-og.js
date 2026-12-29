// generate assets/og.png (1200x630) with headless chrome.
// run: bun scripts/make-og.js
import { findChrome } from "./audit-390.js";

const chromeBin = findChrome();
if (!chromeBin) { console.error("no chrome binary found (set CHROME_BIN)"); process.exit(2); }

const html = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;background:#111;color:#f2f2f2;
font-family:ui-monospace,monospace;padding:64px;overflow:hidden}
h1{font-size:76px;letter-spacing:-2px}.sub{font-size:30px;color:#bbb;margin-top:14px}
.units{display:flex;gap:18px;margin-top:56px}
.unit{border:2px solid #f2f2f2;border-radius:14px;padding:22px 26px;font-size:28px}
.unit b{display:block;font-size:44px;margin-bottom:8px}
.glitch{color:#7dff9a}.pink{color:#ff7dd1}.cyan{color:#7dd7ff}
</style><h1>dashboard <span class="glitch">grammar</span></h1>
<p class="sub">▸ a dashboard is a document · synthetic demo</p>
<div class="units">
<div class="unit"><b>●</b>banner</div><div class="unit"><b class="pink">◆</b>checklist</div>
<div class="unit"><b class="cyan">■</b>work-list</div><div class="unit"><b>▸</b>digest</div>
<div class="unit"><b class="glitch">▲</b>rail</div></div>`;

const port = 9400 + Math.floor(Math.random() * 400);
const proc = Bun.spawn([chromeBin, "--headless=new", "--disable-gpu", "--no-sandbox",
  `--remote-debugging-port=${port}`, "--window-size=1200,630", "about:blank"],
  { stdout: "ignore", stderr: "ignore" });
try {
  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    } catch { /* not up */ }
    if (!target) await Bun.sleep(100);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  });
  const call = (method, params = {}) => new Promise((resolve) => {
    const callId = ++id;
    pending.set(callId, resolve);
    ws.send(JSON.stringify({ id: callId, method, params }));
  });
  await call("Page.enable");
  await call("Emulation.setDeviceMetricsOverride", { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  await call("Page.navigate", { url: "data:text/html;charset=utf-8," + encodeURIComponent(html) });
  await Bun.sleep(600);
  const shot = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  await Bun.write(new URL("../assets/og.png", import.meta.url).pathname,
    Buffer.from(shot.data, "base64"));
  console.log("wrote assets/og.png");
} finally {
  proc.kill();
}
