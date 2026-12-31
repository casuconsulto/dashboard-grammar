// synthetic IdP for tests: real ES256 id_token signing + jwks,
// PKCE verifier check at /token, userinfo scopes, introspection.
// principals are registered by username with concrete scopes;
// loginAs drives the app's real /login -> authorize redirect ->
// /auth/callback flow and returns {cookie, csrf} for req helpers.
import crypto from "node:crypto";

export const TEST_ISSUER = "https://auth.test.invalid";
export const TEST_CLIENT = {
  clientId: "dashboard",
  secret: "test-client-secret",
  redirectUri: "https://dashboard.casuconsulto.click/auth/callback",
  issuer: TEST_ISSUER,
};

export async function makeSyntheticIdp() {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.publicKey.export({ format: "jwk" });
  const kid = "test-" + crypto.randomBytes(6).toString("hex");
  jwk.kid = kid;
  jwk.alg = "ES256";
  const principals = new Map(); // username -> {sub, scopes, roles}
  const codes = new Map(); // code -> {username, nonce, challenge, scope}
  const access = new Map(); // token -> {username, scope, active}
  let seq = 0;

  function register(username, scopes, roles = []) {
    principals.set(username, {
      sub: `principal-${username}`, scopes, roles,
    });
  }
  // scopes for a tenant member: own tenant read/write + builder
  function memberScopes(store, username) {
    const inst = store.getByUsername(username);
    if (!inst) throw new Error(`no tenant ${username}`);
    return [
      `dashboard:tenant:${inst.id}:read`,
      `dashboard:tenant:${inst.id}:write`,
      "dashboard:builder:use",
    ];
  }
  function issueCode(username, { nonce, challenge, scope }) {
    const code = `code-${++seq}-${crypto.randomBytes(8).toString("hex")}`;
    codes.set(code, { username, nonce, challenge, scope });
    return code;
  }
  function signIdToken(username, nonce) {
    const p = principals.get(username);
    const head = Buffer.from(JSON.stringify(
      { alg: "ES256", kid, typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({
      iss: TEST_ISSUER, aud: TEST_CLIENT.clientId, sub: p.sub,
      preferred_username: username, name: username,
      nonce, exp: Math.floor(Date.now() / 1000) + 600,
      iat: Math.floor(Date.now() / 1000),
    })).toString("base64url");
    const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`),
      { key: pair.privateKey, dsaEncoding: "ieee-p1363" })
      .toString("base64url");
    return `${head}.${body}.${sig}`;
  }
  const json = (obj, status = 200) => new Response(JSON.stringify(obj),
    { status, headers: { "content-type": "application/json" } });

  async function fetchImpl(url, opts = {}) {
    const u = new URL(String(url));
    if (u.origin !== TEST_ISSUER) {
      throw new Error(`synthetic idp: unexpected fetch ${url}`);
    }
    if (u.pathname === "/jwks.json") return json({ keys: [jwk] });
    if (u.pathname === "/token") {
      const form = new URLSearchParams(opts.body);
      const rec = codes.get(form.get("code"));
      if (!rec) return json({ error: "invalid_grant" }, 400);
      codes.delete(form.get("code")); // single-use
      if (form.get("client_secret") !== TEST_CLIENT.secret)
        return json({ error: "invalid_client" }, 401);
      const challenge = crypto.createHash("sha256")
        .update(form.get("code_verifier") || "").digest("base64url");
      if (challenge !== rec.challenge)
        return json({ error: "invalid_grant pkce" }, 400);
      // authorize intersection, like the real IdP: granted =
      // requested ∩ principal grants (pattern-aware)
      const p = principals.get(rec.username);
      const grantedScope = rec.scope.split(/\s+/).filter((w) =>
        w === "openid" || w === "profile" || p.scopes.some((g) =>
          g === "*:*" || (g.split(":").length === w.split(":").length
            && g.split(":").every((seg, i) => seg === "*" || seg === w.split(":")[i]))))
        .join(" ");
      const token = `access-${++seq}-${crypto.randomBytes(8).toString("hex")}`;
      access.set(token, { username: rec.username, scope: grantedScope,
        active: true });
      rec.scope = grantedScope;
      return json({
        access_token: token, token_type: "Bearer", expires_in: 3600,
        scope: rec.scope, id_token: signIdToken(rec.username, rec.nonce),
      });
    }
    if (u.pathname === "/userinfo") {
      const token = (opts.headers?.authorization || "").replace("Bearer ", "");
      const rec = access.get(token);
      if (!rec?.active) return json({ error: "invalid_token" }, 401);
      const p = principals.get(rec.username);
      return json({
        sub: p.sub, preferred_username: rec.username, name: rec.username,
        scopes: p.scopes, roles: p.roles,
      });
    }
    if (u.pathname === "/introspect") {
      const form = new URLSearchParams(opts.body);
      const rec = access.get(form.get("token"));
      if (!rec?.active) return json({ active: false });
      return json({ active: true, sub: principals.get(rec.username).sub,
        scope: rec.scope });
    }
    return json({ error: "not found" }, 404);
  }

  return { register, memberScopes, issueCode, fetchImpl,
    revokeAll: () => { for (const r of access.values()) r.active = false; } };
}

function cookiesOf(res) {
  const raw = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie") || ""];
  return raw.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}

// drive /login -> authorize params -> /auth/callback.
// opts: {unlockSecret} posts /unlock after login when given.
export async function loginAs(app, idp, username, { unlockSecret } = {}) {
  const loginRes = await app.fetch(new Request("http://localhost/login"));
  if (loginRes.status !== 303)
    throw new Error(`login expected 303, got ${loginRes.status}`);
  const authorize = new URL(loginRes.headers.get("location"));
  const pending = cookiesOf(loginRes);
  const code = idp.issueCode(username, {
    nonce: authorize.searchParams.get("nonce"),
    challenge: authorize.searchParams.get("code_challenge"),
    scope: authorize.searchParams.get("scope"),
  });
  const cb = await app.fetch(new Request(
    `http://localhost/auth/callback?code=${code}&state=${authorize.searchParams.get("state")}`,
    { headers: { cookie: pending } }));
  if (cb.status !== 303)
    throw new Error(`callback expected 303, got ${cb.status}: ${await cb.text()}`);
  const cookie = cookiesOf(cb).split("; ")
    .find((c) => c.startsWith("__Host-dg_session="));
  if (!cookie) throw new Error("no session cookie from callback");
  const me = await (await app.fetch(new Request("http://localhost/api/me",
    { headers: { cookie } }))).json();
  const csrf = me.csrfToken || null;
  if (unlockSecret && me.encrypted) {
    const un = await app.fetch(new Request("http://localhost/unlock", {
      method: "POST",
      headers: { cookie, "content-type": "application/json",
        "x-csrf-token": csrf },
      body: JSON.stringify({ secret: unlockSecret }),
    }));
    if (un.status !== 200)
      throw new Error(`unlock failed ${un.status}: ${await un.text()}`);
  }
  return { cookie, csrf, me, callback: cb };
}
