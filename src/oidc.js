// unified auth client (spec unified-auth slice 2, cluster B):
// authorization code + PKCE redirect to the IdP at
// auth.casuconsulto.click, property session opaque + server-side
// (24h, then silent re-authorize), scope guards, csrf. adapted
// from deploy-budget router/modules/_shared/oidc.js; this app is
// a tenant service, not a router module, so sessions live in the
// server's in-memory map (restart = re-login, same as before)
// and config comes from the service env file via process.env.
//
// identity/tenant routing is always the IdP. the one named
// exception is content unlock: an encrypted tenant's instance
// key is wrapped by the tenant's unlock secret (the former
// passcode) and a redirect login cannot unwrap it. unlock is a
// post-login step for encrypted content only, never a login
// door — see server.js /unlock.
//
// fail closed: no client secret configured = no new login (503),
// never a local passcode fallback.

import crypto from "node:crypto";

export const ISSUER = "https://auth.casuconsulto.click";
export const SESSION_COOKIE = "__Host-dg_session";
export const PENDING_COOKIE = "__Host-dg_session_pending";
export const OLD_SESSION_COOKIE = "dg_session";
const SESSION_S = 24 * 3600;
const PENDING_S = 600;
const INTROSPECT_CACHE_S = 300;

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const rand = (n = 32) => crypto.randomBytes(n).toString("base64url");
const nowS = () => Math.floor(Date.now() / 1000);

export function scopeAllowed(granted, wanted) {
  const w = wanted.split(":");
  for (const g of granted || []) {
    if (g === "*:*") return true;
    const gp = g.split(":");
    if (gp.length !== w.length) continue;
    if (gp.every((seg, i) => seg === "*" || seg === w[i])) return true;
  }
  return false;
}

// tenant grants are concrete scopes dashboard:tenant:<id>:read|write
// discovered via userinfo (authorize only carries builder/admin;
// requesting a tenant pattern would grant admin only and drop
// members). returns Map tenantId -> Set('read'|'write').
export function tenantGrants(scopes) {
  const out = new Map();
  for (const s of scopes || []) {
    const m = /^dashboard:tenant:([^:*]+):(read|write)$/.exec(s);
    if (!m) continue;
    if (!out.has(m[1])) out.set(m[1], new Set());
    out.get(m[1]).add(m[2]);
  }
  return out;
}

export function isTenantAdmin(scopes) {
  return scopeAllowed(scopes, "dashboard:tenants:admin");
}

// config from env: prod and preview are separate clients with
// separate secrets; whichever secret the service env carries
// selects the client. explicit overrides win (tests).
export function oidcConfig(env = process.env, overrides = {}) {
  const issuer = overrides.issuer || env.AUTH_ISSUER || ISSUER;
  let clientId = overrides.clientId || env.AUTH_CLIENT_ID || null;
  let secret = overrides.secret || null;
  let redirectUri = overrides.redirectUri || env.AUTH_REDIRECT_URI || null;
  if (!clientId) {
    if (env.AUTH_CLIENT_DASHBOARD_SECRET) {
      clientId = "dashboard";
      secret = secret || env.AUTH_CLIENT_DASHBOARD_SECRET;
      redirectUri = redirectUri
        || "https://dashboard.casuconsulto.click/auth/callback";
    } else if (env.AUTH_CLIENT_DASHBOARD_PREVIEW_SECRET) {
      clientId = "dashboard-preview";
      secret = secret || env.AUTH_CLIENT_DASHBOARD_PREVIEW_SECRET;
      redirectUri = redirectUri
        || "https://dashboard-grammar.preview.casuconsulto.click/auth/callback";
    }
  } else if (!secret) {
    secret = clientId === "dashboard-preview"
      ? env.AUTH_CLIENT_DASHBOARD_PREVIEW_SECRET || null
      : env.AUTH_CLIENT_DASHBOARD_SECRET || null;
  }
  return {
    issuer,
    clientId,
    secret: secret || null,
    redirectUri,
    // concrete tenant scopes are granted-scope patterns on the
    // client; authorize grants the intersection of what we ask
    // for, so ask builder + tenants-admin and discover tenant
    // grants from userinfo scopes at callback.
    scopes: ["dashboard:builder:use", "dashboard:tenants:admin"],
    fetchImpl: overrides.fetchImpl || fetch,
  };
}

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function csrfOk(req, session, body) {
  if (!session?.csrf) return false;
  const given = req.headers.get("x-csrf-token") || body?.csrf || "";
  const want = session.csrf;
  return given.length === want.length && want.length > 0
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

function signPending(c, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", c.secret || "unconfigured")
    .update(body).digest("base64url");
  return `${body}.${mac}`;
}
function readPending(c, value) {
  if (!value) return null;
  const [body, mac] = value.split(".");
  if (!body || !mac) return null;
  const want = crypto.createHmac("sha256", c.secret || "unconfigured")
    .update(body).digest("base64url");
  if (mac.length !== want.length
      || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want)))
    return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    return payload.exp > nowS() ? payload : null;
  } catch { return null; }
}

const safeReturn = (r, fallback = "/") =>
  typeof r === "string" && r.startsWith("/") && !r.startsWith("//")
    ? r : fallback;

export function beginLogin(c, { returnTo = "/" } = {}) {
  if (!c.secret || !c.clientId || !c.redirectUri)
    return new Response("auth client unconfigured", { status: 503 });
  const verifier = rand(48);
  const challenge = crypto.createHash("sha256").update(verifier)
    .digest("base64url");
  const state = rand(24);
  const nonce = rand(24);
  const pending = signPending(c, { state, nonce, verifier,
    returnTo: safeReturn(returnTo), exp: nowS() + PENDING_S });
  const u = new URL(`${c.issuer}/authorize`);
  u.searchParams.set("client_id", c.clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", c.redirectUri);
  u.searchParams.set("scope", ["openid", "profile", ...c.scopes].join(" "));
  u.searchParams.set("state", state);
  u.searchParams.set("nonce", nonce);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  const headers = new Headers({ location: u.href });
  headers.append("set-cookie",
    `${PENDING_COOKIE}=${pending}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${PENDING_S}`);
  // old passcode-era cookie dies on sight, never accepted again
  headers.append("set-cookie",
    `${OLD_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return new Response(null, { status: 303, headers });
}

let jwksCache = null; // {issuer, keys, at}
async function verifyIdToken(c, idToken, nonce) {
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) throw new Error("id_token malformed");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  if (header.alg !== "ES256") throw new Error("id_token alg");
  const loadJwks = async () => {
    const r = await c.fetchImpl(`${c.issuer}/jwks.json`);
    if (!r.ok) throw new Error("jwks fetch failed");
    jwksCache = { issuer: c.issuer, keys: (await r.json()).keys,
      at: nowS() };
  };
  if (!jwksCache || jwksCache.issuer !== c.issuer
      || nowS() - jwksCache.at > 3600) await loadJwks();
  let jwk = jwksCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) { await loadJwks(); // key rotation: one refetch
    jwk = jwksCache.keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new Error("id_token kid unknown");
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const ok = crypto.verify("sha256",
    Buffer.from(`${parts[0]}.${parts[1]}`), { key,
      dsaEncoding: "ieee-p1363" },
    Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("id_token signature");
  if (claims.iss !== c.issuer || claims.aud !== c.clientId
      || claims.exp < nowS() || (nonce && claims.nonce !== nonce))
    throw new Error("id_token claims");
  return claims;
}

// callback: exchange code, verify id_token, fetch userinfo for
// the full granted scope set, mint a property session into the
// caller's session map. onSession(session) may set the active
// tenant before the cookie is issued. returns a 303 Response.
export async function handleCallback(req, c, sessions, { onSession } = {}) {
  const url = new URL(req.url);
  const cookies = parseCookies(req);
  const pending = readPending(c, cookies[PENDING_COOKIE]);
  const clearPending =
    `${PENDING_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  const fail = (msg, status = 400) => new Response(
    `login failed: ${msg}`, { status,
      headers: { "set-cookie": clearPending,
        "content-type": "text/plain" } });
  if (!c.secret) return fail("auth client unconfigured", 503);
  if (url.searchParams.get("error"))
    return fail(url.searchParams.get("error"), 401);
  if (!pending || url.searchParams.get("state") !== pending.state)
    return fail("state mismatch");
  const code = url.searchParams.get("code");
  if (!code) return fail("no code");
  let tok;
  try {
    const r = await c.fetchImpl(`${c.issuer}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code,
        client_id: c.clientId, client_secret: c.secret,
        redirect_uri: c.redirectUri,
        code_verifier: pending.verifier }).toString(),
    });
    if (!r.ok) return fail("token exchange refused", 401);
    tok = await r.json();
  } catch { return fail("identity provider unreachable", 503); }
  let claims;
  try { claims = await verifyIdToken(c, tok.id_token, pending.nonce); }
  catch (e) { return fail(e.message, 401); }
  let profile = {};
  try {
    const r = await c.fetchImpl(`${c.issuer}/userinfo`, {
      headers: { authorization: `Bearer ${tok.access_token}` } });
    if (r.ok) profile = await r.json();
  } catch { /* token scopes still apply */ }
  // session scopes: token scopes + userinfo grants, filtered to
  // this property (plus admin wildcard) so unrelated estate
  // scopes never ride into a dashboard session.
  // token scopes are intersected with userinfo grants when we
  // have them: a requested-but-ungranted scope must never ride
  // into the session even if a token endpoint echoes it back.
  const granted = profile.scopes || null;
  const tokenScopes = (tok.scope || "").split(/\s+/).filter(Boolean)
    .filter((s) => !granted || s === "openid" || s === "profile"
      || scopeAllowed(granted, s));
  const all = new Set([...tokenScopes, ...(granted || [])]);
  const scopes = [...all].filter(
    (s) => s === "*:*" || s.startsWith("dashboard:"));
  const token = rand(32);
  const session = {
    principalId: claims.sub,
    username: claims.preferred_username || profile.preferred_username || null,
    display: claims.name || profile.name || null,
    scopes,
    roles: profile.roles || [],
    accessToken: tok.access_token,
    csrf: rand(24),
    instanceId: null, // active tenant, set by onSession / switch
    instanceKeyRaw: null, // unwrapped only via /unlock, memory only
    createdAt: nowS(),
    expiresAt: Date.now() + SESSION_S * 1000,
    introspectedAt: nowS(),
  };
  if (onSession) onSession(session);
  sessions.set(sha(token), session);
  const headers = new Headers({ location: safeReturn(pending.returnTo) });
  headers.append("set-cookie",
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_S}`);
  headers.append("set-cookie", clearPending);
  headers.append("set-cookie",
    `${OLD_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return new Response(null, { status: 303, headers });
}

export function sessionFromReq(req, sessions) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const session = sessions.get(sha(token));
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(sha(token));
    return null;
  }
  return { session, sessionId: sha(token) };
}

// introspection, cached; network failure keeps the session, a
// definitive active:false kills it.
export async function liveSession(req, c, sessions) {
  const found = sessionFromReq(req, sessions);
  if (!found) return null;
  const { session, sessionId } = found;
  if (!session.accessToken) return found;
  if (session.introspectedAt
      && nowS() - session.introspectedAt < INTROSPECT_CACHE_S)
    return found;
  try {
    const r = await c.fetchImpl(`${c.issuer}/introspect`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: session.accessToken, client_id: c.clientId,
        client_secret: c.secret || "" }).toString(),
    });
    if (!r.ok) return found;
    const data = await r.json();
    if (!data.active) {
      sessions.delete(sessionId);
      return null;
    }
    session.introspectedAt = nowS();
    return found;
  } catch { return found; }
}

export function endSession(req, sessions) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) sessions.delete(sha(token));
  const headers = new Headers({ location: "/login" });
  headers.append("set-cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  headers.append("set-cookie",
    `${OLD_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return new Response(null, { status: 303, headers });
}
