// dashboard grammar: visual parity + theme facility tests.
// covers: theme definition format (base tokens are defaults, not a
// cage; tenant-namespaced custom tokens + custom token types;
// component bindings may reference custom tokens; unknown token/type
// fails loud or resolves through a declared fallback with a warning;
// no css injection through values), hub as a built-in definition
// instance, render scoping (hub rail/wide/banner/search/pet chrome
// markers vs default), export/import carrying definitions, editor
// api (get/put/preview), auth + tenant isolation, public pet with
// no selector, login default, prod doc hub, templates default.

import { describe, test, expect, beforeAll } from "bun:test";
import { readFileSync } from "node:fs";
import {
  resolveTheme, validateThemeDefinition, themeFragmentCss,
  themeCssVars, HUB_THEME, DEFAULT_THEME, ThemeError,
} from "../src/theme.js";
import { validateGrammarDoc, exportDoc, importDoc } from "../src/grammar.js";
import { globalRegistry } from "../src/registry.js";
import { renderDashboard } from "../src/render.js";
import { ozParityDoc, ozParityData, ozOverlay, demoDoc, demoData } from "../demo/seed.js";
import { ozProdDoc, applyOzProdStyle } from "../src/prod.js";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import { makeSyntheticIdp, loginAs, TEST_CLIENT } from "./oidc-helper.js";
const csrfByCookie = new Map();
let idp;


const JOE_THEME = {
  version: 1,
  name: "joe-look",
  title: "joe look",
  structure: "default",
  tokens: {
    paper: { type: "color", value: "#101418" },
    "joe:accent": { type: "color", value: "#ff8800", description: "joe orange" },
    "joe:glow": { type: "joe:soft-shadow", value: "0 0 12px #ff8800" },
    "joe:mood": { type: "joe:mood", value: "loud" },
  },
  tokenTypes: {
    "joe:soft-shadow": {
      valueType: "shadow", default: "none", fallback: "none",
      description: "glow under cards",
    },
    "joe:mood": {
      valueType: "enum", values: ["quiet", "loud"], default: "quiet",
      description: "how loud the look is",
    },
  },
  typography: { fontFamily: "font-mono", baseSize: "15px", buttonCase: "uppercase" },
  components: {
    unit: { background: "paper", boxShadow: "joe:glow", borderColor: "joe:accent" },
    unitTitle: { color: { token: "joe:missing", fallback: "#ff8800" } },
  },
  layout: { railUnits: [], wideUnits: [] },
  chrome: { pet: false, selector: false },
};

describe("theme definition format", () => {
  test("hub and default are built-in definition instances of the format", () => {
    const hub = resolveTheme("hub");
    expect(hub.definition.structure).toBe("hub");
    expect(hub.definition.chrome.pet).toBe(true);
    expect(hub.definition.chrome.selector).toBe(true);
    const vars = themeCssVars(hub.definition);
    expect(vars["--dg-paper"]).toBe("#050505");
    expect(vars["--dg-card"]).toBe("#0b0b0a");
    expect(vars["--dg-line"]).toBe("#33332a");
    expect(vars["--dg-ink"]).toBe("#eceade");
    expect(vars["--dg-ok"]).toBe("#00ff66");
    expect(vars["--dg-warn"]).toBe("#ffb000");
    expect(vars["--dg-blue"]).toBe("#00e5d0");
    expect(vars["--dg-bad"]).toBe("#ff5d5d");
    expect(vars["--dg-radius-card"]).toBe("3px");
    expect(vars["--dg-radius-control"]).toBe("2px");
    expect(vars["--dg-border-width"]).toBe("2px");
    expect(vars["--dg-shadow-card"]).toContain("6px 6px 0");
    expect(vars["--dg-font-mono"]).toContain("GohuFont");
    const def = resolveTheme(undefined);
    expect(def.definition.name).toBe("default");
    expect(def.definition.chrome.pet).toBe(false);
    expect(() => resolveTheme("nope")).toThrow(/unknown theme "nope"/);
    expect(validateThemeDefinition(HUB_THEME).warnings).toEqual([]);
    expect(validateThemeDefinition(DEFAULT_THEME).warnings).toEqual([]);
  });

  test("custom tokens + custom token types validate and compile", () => {
    const { definition, warnings } = validateThemeDefinition(JOE_THEME);
    // the unitTitle binding references an unknown token with a
    // declared fallback: resolves, and says so.
    expect(warnings.join(" ")).toContain("joe:missing");
    const vars = themeCssVars(definition);
    expect(vars["--dg-joe-accent"]).toBe("#ff8800");
    expect(vars["--dg-joe-glow"]).toBe("0 0 12px #ff8800");
    expect(vars["--dg-paper"]).toBe("#101418");
    const css = themeFragmentCss(definition, ".dg-theme-joe-look");
    expect(css).toContain("box-shadow:var(--dg-joe-glow)");
    expect(css).toContain("border-color:var(--dg-joe-accent)");
    expect(css).toContain("color:#ff8800"); // declared fallback binding
  });

  test("unknown token/type fails loud without a declared fallback", () => {
    const badBinding = structuredClone(JOE_THEME);
    badBinding.components.unitTitle = { color: "joe:missing" };
    expect(() => validateThemeDefinition(badBinding)).toThrow(/unknown token "joe:missing"/);

    const badType = structuredClone(JOE_THEME);
    badType.tokens["joe:glow"] = { type: "joe:undeclared", value: "none" };
    expect(() => validateThemeDefinition(badType)).toThrow(/unknown token type "joe:undeclared"/);

    const badValueType = structuredClone(JOE_THEME);
    badValueType.tokenTypes["joe:soft-shadow"].valueType = "sparkles";
    expect(() => validateThemeDefinition(badValueType)).toThrow(/unknown valueType "sparkles"/);

    const badEnum = structuredClone(JOE_THEME);
    badEnum.tokens["joe:mood"] = { type: "joe:mood", value: "deafening" };
    expect(() => validateThemeDefinition(badEnum)).toThrow(/not a valid joe:mood/);

    // bare unknown token: namespace teaching, not a silent accept
    const bare = structuredClone(JOE_THEME);
    bare.tokens.glow = { type: "color", value: "#ffffff" };
    expect(() => validateThemeDefinition(bare)).toThrow(/unknown token "glow"/);
    expect(() => validateThemeDefinition(bare)).toThrow(/joe:glow/);

    // un-namespaced custom type refused
    const bareType = structuredClone(JOE_THEME);
    bareType.tokenTypes["soft-shadow"] = { valueType: "shadow" };
    expect(() => validateThemeDefinition(bareType)).toThrow(/not tenant-namespaced/);
  });

  test("declared fallbacks resolve with warnings, never silently", () => {
    const withFallback = structuredClone(JOE_THEME);
    withFallback.tokens["joe:glow"] = {
      type: "joe:undeclared", value: "whatever", fallback: "none",
    };
    const { definition, warnings } = validateThemeDefinition(withFallback);
    expect(warnings.join(" ")).toContain("joe:undeclared");
    expect(themeCssVars(definition)["--dg-joe-glow"]).toBe("none");
  });

  test("no css/js injection through theme values", () => {
    const attacks = [
      ["paper", { type: "color", value: "red; } body{display:none}" }],
      ["paper", { type: "color", value: "url(javascript:alert(1))" }],
      ["radius-card", { type: "length", value: "3px; background:url(x)" }],
      ["font-mono", { type: "font-stack", value: "x; } </style><script>alert(1)</script>" }],
      ["shadow-card", { type: "shadow", value: "0 0 1px url(evil)" }],
      ["marker-section", { type: "string", value: "<script>alert(1)</script>" }],
    ];
    for (const [name, entry] of attacks) {
      const def = structuredClone(JOE_THEME);
      def.tokens[name] = entry;
      expect(() => validateThemeDefinition(def)).toThrow(ThemeError);
    }
    const bindingAttack = structuredClone(JOE_THEME);
    bindingAttack.components.unit = { background: { value: "#fff; } *{display:none}" } };
    expect(() => validateThemeDefinition(bindingAttack)).toThrow(/not a valid color/);
  });

  test("grammar doc carries shell.theme; export/import carries the definition", () => {
    const doc = demoDoc();
    doc.shell = { banner: true, search: true, theme: JOE_THEME };
    validateGrammarDoc(doc, globalRegistry);
    const exported = exportDoc(doc, globalRegistry);
    expect(exported).toContain("joe:soft-shadow");
    const imported = importDoc(exported, globalRegistry);
    expect(imported.shell.theme.name).toBe("joe-look");
    expect(imported.shell.theme.tokenTypes["joe:mood"].values).toEqual(["quiet", "loud"]);

    const bad = demoDoc();
    bad.shell = { theme: "nope" };
    expect(() => validateGrammarDoc(bad, globalRegistry)).toThrow(/unknown theme "nope"/);
  });
});

describe("render scoping", () => {
  test("hub structure: themed root, banner, search toggle, rail/wide, readout", () => {
    const doc = ozProdDoc();
    const html = renderDashboard(doc, ozParityData(), ozOverlay);
    expect(html).toContain('class="dg dg-theme-hub dg-structure-hub"');
    expect(html).toContain("--dg-paper:var(--paper,#050505)"); // catalogue alias layer
    expect(html).toContain("dg-banner-attn"); // synthetic needs-you data needs attention
    expect(html).toContain("data-search-toggle");
    expect(html).toContain("data-status-filter");
    expect(html).toContain('<aside class="dg-rail"');
    expect(html).toContain('data-unit="for-you"');
    expect(html).toContain('class="dg-wide"');
    expect(html).toContain("dg-readout-cell");
    expect(html).toContain("dg-isq");
    expect(html).toContain("check-ins"); // unit count label
    // content parity: same units, same order in the doc
    const unitOrder = [...html.matchAll(/data-unit="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(unitOrder).size).toBe(doc.panes[0].units.length);
  });

  test("default structure: no hub chrome, neutral vars", () => {
    const html = renderDashboard(demoDoc(), demoData());
    expect(html).toContain("dg-theme-default");
    expect(html).not.toContain("dg-theme-hub");
    expect(html).not.toContain('<aside class="dg-rail"');
    expect(html).toContain("--dg-paper:#111111");
  });

  test("custom theme renders its own vars and bindings, scoped", () => {
    const doc = demoDoc();
    doc.shell = { banner: true, search: true, theme: JOE_THEME };
    const html = renderDashboard(doc, demoData());
    expect(html).toContain("dg-theme-joe-look");
    expect(html).toContain("--dg-joe-accent:#ff8800");
    expect(html).toContain("theme warning:");
    expect(html).not.toContain("dg-structure-hub");
  });

  test("prod doc is hub; templates stay default", () => {
    const prod = ozProdDoc();
    expect(prod.shell.theme).toBe("hub");
    expect(prod.title).toBe("oz's muse dash");
    for (const name of ["blank", "minimal", "projects", "sections", "today"]) {
      const template = JSON.parse(readFileSync(
        new URL(`../templates/${name}.json`, import.meta.url), "utf8"));
      expect(template.shell?.theme ?? "default").toBe("default");
    }
  });
});

describe("theme api + pages", () => {
  let store, app, ozCookie, joeCookie;
  const req = (path, { method = "GET", body, cookie, token } = {}) => {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (cookie) headers.cookie = cookie;
    if (cookie && csrfByCookie.has(cookie)) headers["x-csrf-token"] = csrfByCookie.get(cookie);
    if (token) headers.authorization = `Bearer ${token}`;
    return app.fetch(new Request(`http://localhost${path}`, {
      method, headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }));
  };
  const login = async (username, passcode) => {
    idp.register(username, idp.memberScopes(store, username), ["member"]);
    const { cookie, csrf } = await loginAs(app, idp, username,
      { unlockSecret: passcode });
    csrfByCookie.set(cookie, csrf);
    return cookie;
  };

  beforeAll(async () => {
    store = new Store();
    const oz = await provisionInstance(store, {
      username: "oz", passcode: "oz-passcode-1234", encrypted: false,
      publicView: true, grammarDoc: ozProdDoc(), overlay: ozOverlay,
    });
    void oz;
    await provisionInstance(store, {
      username: "joe", passcode: "joe-passcode-1234", encrypted: false,
      publicView: false, grammarDoc: demoDoc(),
    });
    idp = await makeSyntheticIdp();
    app = await createApp({ store, fetchImpl: idp.fetchImpl, oidc: { ...TEST_CLIENT } });
    ozCookie = await login("oz", "oz-passcode-1234");
    joeCookie = await login("joe", "joe-passcode-1234");
  });

  test("authed hub dashboard: topbar, pet, selector; public: pet, readonly selector; login default", async () => {
    const dash = await (await req("/", { cookie: ozCookie })).text();
    expect(dash).toContain('class="theme-hub"');
    expect(dash).toContain('id="themeBtn"');
    expect(dash).toContain("customize");
    expect(dash).toContain("data-casu-pet");
    expect(dash).toContain("tacitus. he changes with the theme.");
    expect(dash).toContain("CasuThemes.mount");
    expect(dash).toContain("themes.casuconsulto.click/selector.js");
    expect(dash).toContain("/theme-catalogue.css");
    expect(dash).toContain("casu-theme"); // boot snippet
    expect(dash).toContain("oz&#39;s muse dash");

    const pub = await (await req("/view/oz")).text();
    expect(pub).toContain("data-casu-pet");
    expect(pub).toContain("CasuThemes.mount");
    expect(pub).toContain("readonly:true");
    expect(pub).toContain('id="themeBtn"');
    expect(pub).not.toContain('id="customizeBtn"');

    const loginRes = await req("/login");
    expect(loginRes.status).toBe(303); // IdP redirect, no local page

    const joeDash = await (await req("/", { cookie: joeCookie })).text();
    expect(joeDash).toContain('class="theme-default"');
    expect(joeDash).not.toContain("data-casu-pet");
    expect(joeDash).not.toContain("CasuThemes.mount");
  });

  test("pet + catalogue routes serve the vendored assets", async () => {
    const pet = await req("/pet.js");
    expect(pet.status).toBe(200);
    expect(await pet.text()).toContain("CasuPet");
    const catalogue = await req("/theme-catalogue.css");
    expect(catalogue.status).toBe(200);
    const css = await catalogue.text();
    expect(css).toContain('--paper: #050505');
    expect(css).toContain("GohuFont");
    expect(css).toContain('data-font="gohu"');
  });

  test("editor api: get, preview, save custom, isolation, invalid refused", async () => {
    const got = await (await req("/api/theme", { cookie: joeCookie })).json();
    expect(got.definition.name).toBe("default");
    expect(got.catalogue.baseTokens.paper.type).toBe("color");
    expect(got.builtins.hub.structure).toBe("hub");
    expect(got.username).toBe("joe");

    const preview = await req("/api/theme/preview", {
      method: "POST", cookie: joeCookie, body: { definition: JOE_THEME },
    });
    expect(preview.status).toBe(200);
    const previewJson = await preview.json();
    expect(previewJson.css).toContain("--dg-joe-accent:#ff8800");
    expect(previewJson.warnings.join(" ")).toContain("joe:missing");
    // preview does not save
    const stillDefault = await (await req("/api/theme", { cookie: joeCookie })).json();
    expect(stillDefault.definition.name).toBe("default");

    const saved = await req("/api/theme", {
      method: "PUT", cookie: joeCookie, body: { definition: JOE_THEME },
    });
    expect(saved.status).toBe(200);
    const after = await (await req("/api/theme", { cookie: joeCookie })).json();
    expect(after.definition.name).toBe("joe-look");
    expect(after.definition.tokenTypes["joe:soft-shadow"].valueType).toBe("shadow");

    // export carries the definition
    const exported = await (await req("/api/export", { cookie: joeCookie })).json();
    expect(JSON.stringify(exported)).toContain("joe:soft-shadow");

    // oz is untouched by joe's theme (tenant isolation)
    const ozTheme = await (await req("/api/theme", { cookie: ozCookie })).json();
    expect(ozTheme.definition.name).toBe("hub");

    // invalid definition refused loud, saved theme unchanged
    const bad = structuredClone(JOE_THEME);
    bad.tokens.paper = { type: "color", value: "red; } body{display:none}" };
    const refused = await req("/api/theme", {
      method: "PUT", cookie: joeCookie, body: { definition: bad },
    });
    expect(refused.status).toBe(400);
    const unchanged = await (await req("/api/theme", { cookie: joeCookie })).json();
    expect(unchanged.definition.tokens.paper.value).toBe("#101418");

    // unauthenticated + cross-tenant naming refused
    expect((await req("/api/theme")).status).toBe(401);
    const ozInstance = store.getByUsername("oz");
    const cross = await req(`/api/theme?instanceId=${ozInstance.id}`, { cookie: joeCookie });
    expect(cross.status).toBe(403);
  });

  test("builder carries the visual theme editor", async () => {
    const builder = await (await req("/builder", { cookie: ozCookie })).text();
    expect(builder).toContain('id="theme-editor"');
    expect(builder).toContain('id="theme-tokens"');
    expect(builder).toContain('id="theme-add-token"');
    expect(builder).toContain('id="theme-add-type"');
    expect(builder).toContain('id="theme-bindings"');
    expect(builder).toContain("/api/theme/preview");
    expect(builder).toContain('id="theme-preview"');
    expect((await req("/builder")).status).toBe(303); // IdP redirect
  });

  test("applyOzProdStyle updates a pre-style live doc idempotently", async () => {
    const legacyStore = new Store();
    const doc = ozParityDoc(); // pre-style: title dashboard, no theme
    await provisionInstance(legacyStore, {
      username: "oz", passcode: "oz-passcode-1234", encrypted: false,
      publicView: true, grammarDoc: doc, overlay: ozOverlay,
    });
    const first = applyOzProdStyle(legacyStore);
    expect(first.changed).toBe(true);
    const instance = legacyStore.getByUsername("oz");
    expect(instance.grammarDoc.shell.theme).toBe("hub");
    expect(instance.grammarDoc.title).toBe("oz's muse dash");
    expect(instance.audit.some((a) => a.action === "theme.apply_prod_style")).toBe(true);
    const second = applyOzProdStyle(legacyStore);
    expect(second.changed).toBe(false);
  });
});
